import type { CapabilityBus } from './index.js';
import type { TeamRole, TeamSlot, TeamSpec } from '@hlhaya-porta/contracts';
import { currentHead, exactPath, gitBytes } from './collaboration-git.js';
import { requireOk } from './file-data.js';

type Slots = Record<TeamRole, Pick<TeamSlot, 'writablePaths' | 'writableGlobs' | 'requestedPaths'>>;
type Owner = TeamSpec['owners'][number];
type Scope = { kind: 'exact' | 'tree' | 'descendants' | 'children'; path: string; suffix?: string };
const roles: TeamRole[] = ['engineering', 'ui'];

// Two worktrees can contain different casings for the same Windows project path.
function pathKey(p: string) {
  exactPath(p);
  requireOk(
    p === p.normalize('NFC') && [...p].every((c) => [...c.toUpperCase()].length === 1),
    'INVALID_TEAM_PATH',
  );
  return p.toUpperCase();
}
function folderOf(p: string) {
  const slash = p.lastIndexOf('/');
  return slash < 0 ? '' : p.slice(0, slash);
}
function inside(p: string, root: string) {
  return p === root || p.startsWith(root + '/');
}

function globScope(pattern: string): Scope {
  // Only a literal path, dir/**, dir/* or dir/*.suffix is supported. No recursive mid-pattern traversal.
  requireOk(!/[\[\]{}!]/.test(pattern), 'UNSUPPORTED_TEAM_GLOB');
  const dir = folderOf(pattern),
    base = pattern.slice(dir ? dir.length + 1 : 0);
  if (!pattern.includes('*')) {
    pathKey(pattern);
    return { kind: 'exact', path: pattern };
  }
  if (dir) pathKey(dir);
  if (base === '**' && dir) return { kind: 'descendants', path: dir };
  requireOk(/^\*(?:\.[\p{L}\p{N}_-]+)*$/u.test(base), 'UNSUPPORTED_TEAM_GLOB');
  if (base.length > 1) pathKey('file' + base.slice(1));
  return { kind: 'children', path: dir, suffix: base.slice(1) };
}
function matches(s: Scope, file: string) {
  const key = pathKey(file),
    root = s.path ? pathKey(s.path) : '';
  if (s.kind === 'exact') return key === root;
  if (s.kind === 'tree') return inside(key, root);
  if (s.kind === 'descendants') return key.startsWith(root + '/');
  return folderOf(key) === root && key.endsWith(s.suffix!.toUpperCase());
}
function intersection(a: Scope, b: Scope): Scope | undefined {
  if (a.kind === 'exact') return matches(b, a.path) ? a : undefined;
  if (b.kind === 'exact') return matches(a, b.path) ? b : undefined;
  const x = a.path.toUpperCase(),
    y = b.path.toUpperCase();
  if (a.kind === 'children' && b.kind === 'children') {
    if (x !== y) return undefined;
    const u = a.suffix!.toUpperCase(),
      v = b.suffix!.toUpperCase();
    return u.endsWith(v) ? a : v.endsWith(u) ? b : undefined;
  }
  if (a.kind === 'children' || b.kind === 'children') {
    const children = a.kind === 'children' ? a : b,
      tree = a.kind === 'children' ? b : a;
    if (inside(children.path.toUpperCase(), tree.path.toUpperCase())) return children;
    if (tree.kind === 'tree' && matches(children, tree.path)) return { kind: 'exact', path: tree.path };
    return undefined;
  }
  if (x === y) return a.kind === 'descendants' ? a : b;
  return inside(x, y) ? a : inside(y, x) ? b : undefined;
}
function declarations(slot: Slots[TeamRole]) {
  const writable: Scope[] = [
    ...slot.writablePaths.map((path) => {
      pathKey(path);
      return { kind: 'tree' as const, path };
    }),
    ...slot.writableGlobs.map(globScope),
  ];
  const requested: Scope[] = slot.requestedPaths.map((path) => {
    pathKey(path);
    requireOk(
      writable.some((scope) => matches(scope, path)),
      'TEAM_REQUEST_OUT_OF_SCOPE',
    );
    return { kind: 'exact', path };
  });
  return { writable, requested };
}
function scopeLabel(s: Scope) {
  if (s.kind === 'children') return (s.path ? s.path + '/' : '') + '*' + s.suffix;
  return s.path;
}
function ownersByPath(owners: readonly Owner[]) {
  return owners.map(({ path, ownerRole }) => {
    requireOk(roles.includes(ownerRole), 'INVALID_TEAM_ROLE');
    return { path: pathKey(path), ownerRole };
  });
}
function ownerFor(path: string, owners: readonly Owner[]) {
  const covered = owners.filter((o) => inside(path.toUpperCase(), o.path));
  const first = covered[0]?.ownerRole;
  return covered.every((o) => o.ownerRole === first) ? first : undefined;
}
function uniqueCoverage(scope: Scope, owners: readonly Owner[]) {
  const resolved = ownerFor(scope.path, owners);
  if (!resolved) return false;
  // A child assignment to the opposite role leaves the inherited ownership ambiguous.
  return !owners.some((o) => o.ownerRole !== resolved && matches(scope, o.path));
}
export function teamConflicts(slots: Slots, owners: readonly Owner[]) {
  const eng = declarations(slots.engineering),
    ui = declarations(slots.ui);
  return conflicts(eng, ui, ownersByPath(owners));
}
function conflicts(
  eng: ReturnType<typeof declarations>,
  ui: ReturnType<typeof declarations>,
  assigned: Owner[],
) {
  const conflicts = new Map<string, { path: string; roles: TeamRole[] }>();
  for (const a of eng.writable)
    for (const b of ui.writable) {
      const overlap = intersection(a, b);
      if (overlap && !uniqueCoverage(overlap, assigned)) {
        const path = scopeLabel(overlap);
        conflicts.set(path.toUpperCase(), { path, roles: [...roles] });
      }
    }
  return [...conflicts.values()].sort((a, b) => a.path.localeCompare(b.path, 'en'));
}
export function allowTeamWrite(slots: Slots, owners: readonly Owner[], role: TeamRole, relativePath: string) {
  // The caller independently binds the real workspace identity before invoking any I/O.
  if (!roles.includes(role)) return false;
  try {
    const key = pathKey(relativePath),
      assigned = ownersByPath(owners);
    const own = declarations(slots[role]),
      other = declarations(slots[role === 'engineering' ? 'ui' : 'engineering']);
    if (!own.writable.some((s) => matches(s, relativePath))) return false;
    if (own.requested.length && !own.requested.some((s) => matches(s, relativePath))) return false;
    if (conflicts(own, other, assigned).length) return false;
    const conflicting = other.writable.some((s) => matches(s, relativePath));
    if (conflicting || assigned.some((o) => inside(key, o.path)))
      return ownerFor(relativePath, assigned) === role;
    return true;
  } catch {
    return false;
  }
}
export async function assertTeamClean(bus: CapabilityBus): Promise<boolean> {
  const signal = new AbortController().signal;
  await currentHead(bus, signal);
  const common = ['--no-optional-locks', '-c', 'core.ignoreStat=false'];
  const status = await gitBytes(
    bus,
    [...common, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=none'],
    signal,
  );
  if (status.length) return false;
  // Git may skip disk checks on assume-unchanged or sparse entries. An unverifiable tree cannot be accepted.
  const files = await gitBytes(bus, [...common, 'ls-files', '-v', '-z'], signal);
  return files
    .toString('utf8')
    .split('\0')
    .every((row) => !row || row.startsWith('H '));
}
