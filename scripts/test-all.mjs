// Run with: node --test scripts/test-all.mjs
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

async function* discover(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* discover(path);
    else if (entry.isFile() && entry.name.endsWith('.test.mjs')) yield path;
  }
}

const root = fileURLToPath(new URL('../frontend/src/', import.meta.url));
const paths = [];
for await (const path of discover(root)) paths.push(path);
if (!paths.length) throw new Error('No *.test.mjs files found in frontend/src');

// Use one ESM registry: domain.test.mjs already imports other suites. Their
// top-level tests register once, regardless of which import reaches them first.
for (const path of paths.sort()) await import(pathToFileURL(path).href);
