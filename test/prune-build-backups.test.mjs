import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pruneBuildBackups } from '../scripts/prune-build-backups.mjs';

test('旧ビルドは自動退避の新しい3世代を残し、配信中・手動退避・シンボリックリンクを保持する', async t => {
  const root = await mkdtemp(join(tmpdir(), 'shogi-builds-'));
  t.after(() => rm(root, { recursive:true, force:true }));
  const backup = i => `.next-update-170000000000${i}-previous`;
  const other = ['.next', '.next-before-manual', '.next-update-1700000000006'];
  for (const name of [...other, ...[2, 5, 1, 4, 3].map(backup)]) await mkdir(join(root, name));
  await symlink(join(root, '.next'), join(root, backup(6)));
  assert.equal(await pruneBuildBackups(root), 2);
  assert.deepEqual((await readdir(root)).sort(), [...other, ...[3, 4, 5, 6].map(backup)].sort());
  assert.equal(await pruneBuildBackups(root), 0);
});
