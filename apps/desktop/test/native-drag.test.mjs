import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { stageExportableDragFile, verifyCasAssetPath } from '../dist/native-drag.js';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

const sha256 = (b) => createHash('sha256').update(b).digest('hex');

test('027 Desktop：原生文件拖出严格核验 CAS 根目录包含关系并拦截越界与符号链接', async (t) => {
  const base = resolveTestRoot("tests");
  await fs.mkdir(base, { recursive: true });
  const dir = await fs.mkdtemp(path.join(base, 'native-drag-027-'));
  const casRoot = path.join(dir, 'cas');
  const stagingDir = path.join(dir, 'staging');
  const outsideFile = path.join(dir, 'secret.txt');
  await fs.mkdir(casRoot, { recursive: true });
  await fs.writeFile(outsideFile, 'outside-cas-secret', 'utf8');
  t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 }));

  const validBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
  const validSha = sha256(validBytes);
  await fs.writeFile(path.join(casRoot, validSha), validBytes);

  const verified = await verifyCasAssetPath(casRoot, validSha);
  assert.equal(path.basename(verified), validSha);

  const exported = await stageExportableDragFile(casRoot, stagingDir, {
    id: 'asset-1',
    sha256: validSha,
    mimeType: 'image/png',
  });
  assert.ok(exported.endsWith('.png'));
  assert.deepEqual(await fs.readFile(exported), validBytes);

  // Reject traversal / malformed hash / missing file
  for (const bad of ['../secret.txt', 'not-a-sha256', 'f'.repeat(64)]) {
    await assert.rejects(() => verifyCasAssetPath(casRoot, bad), /UNSAFE_DRAG_PATH/);
  }

  // Reject symlink inside CAS pointing to outsideFile, or NTFS junction on casRoot without admin elevation
  const fakeSha = 'a'.repeat(64);
  let symlinkCreated = false;
  try {
    await fs.symlink(outsideFile, path.join(casRoot, fakeSha));
    symlinkCreated = true;
  } catch {
    const outsideDir = path.join(dir, 'outside-dir');
    const junctionRoot = path.join(dir, 'cas-junction');
    await fs.mkdir(outsideDir, { recursive: true });
    await fs.writeFile(path.join(outsideDir, validSha), validBytes);
    await fs.symlink(outsideDir, junctionRoot, 'junction');
    await assert.rejects(() => verifyCasAssetPath(junctionRoot, validSha), /UNSAFE_DRAG_PATH/);
  }
  if (symlinkCreated) {
    await assert.rejects(() => verifyCasAssetPath(casRoot, fakeSha), /UNSAFE_DRAG_PATH/);
  }
});
