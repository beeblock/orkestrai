import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
// Remove only development source maps, never executable source or declarations.
// Do not follow links into the developer's node_modules or another directory.
export async function trimPackageSourceMaps(root) {
  let removed = 0;
  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile() && entry.name.endsWith('.map')) { await rm(path); removed++; }
    }
  }
  await walk(root);
  return removed;
}
