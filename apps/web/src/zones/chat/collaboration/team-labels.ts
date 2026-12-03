import type { NativeStatus, TeamRole } from '@hlhaya-porta/contracts';
export const roleList: TeamRole[] = ['engineering', 'ui'];
export const roleLabel: Record<TeamRole, string> = { engineering: '工程位', ui: '界面位' };
export const taskState: Record<NativeStatus, string> = {
  ready: '待批准',
  running: '运行中',
  paused: '已暂停',
  needs_rework: '待返工',
  submit_uncertain: '提交回执待核对',
  dispatch_uncertain: '派发回执待核对',
  passed: '待认可',
  accepted: '已认可',
  stale: '交付已失效',
  revoked: '已撤权',
};
const problems: Record<string, string> = {
  TEAM_PATH_CONFLICT: '请为重叠路径指定唯一负责人',
  ACK_REQUIRED: '请接收当前版本的验收口径',
  OLD_DELIVERY_REVISION: '上次交付来自旧版，请按当前版本重验',
  DELIVERY_REQUIRED: '等待本工作树的交付',
  REVIEW_REQUIRED: '登记检查和独立复核尚未全部通过',
  OPEN_CONNECTION_REQUEST: '还有接线请求待双方办结',
  WORKTREE_DIRTY: '工作树有改动，请复查当前版本',
  DELIVERY_CHANGED: '提交、契约或工作区内容已变化，请重新核验',
  CONTRACT_HASH_MISMATCH: '双树交付的契约哈希不同，请对齐后重验',
  OWNER_ROLE_DENIED: '该文件不属于此角色的授权范围',
  WORKSPACE_GRANT_REQUIRED: '原工作树的授权已失效',
  ROOT_LIMIT: '根任务的调用额度已用尽',
};
export const blockerText = (code: string) => (problems[code] ? problems[code] + ' · ' + code : code);
export const filters = [
  ['active', '进行中'],
  ['review', '待复核'],
  ['uncertain', '未知待核对'],
  ['completed', '已完成'],
  ['revoked', '已撤权'],
] as const;
export const lines = (s: string) =>
  s
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean);
