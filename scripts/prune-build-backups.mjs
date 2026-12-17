import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

export async function pruneBuildBackups(root) {
  const entries = await readdir(root, { withFileTypes: true });
  const backups = entries
    .filter(entry => entry.isDirectory() && /^\.next-update-\d{13}-previous$/.test(entry.name))
    .map(entry => entry.name)
    .sort().reverse();
  for (const name of backups.slice(3)) {
    await rm(join(root, name), { recursive: true });
  }
  return Math.max(0, backups.length - 3);
}
