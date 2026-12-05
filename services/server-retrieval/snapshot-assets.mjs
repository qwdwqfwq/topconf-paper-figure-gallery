// Records an independent, read-only input inventory; never edits gallery locks.
import path from 'node:path';
import {realpath, writeFile} from 'node:fs/promises';
import {ASSET_FILES, sha256} from './engine.mjs';
const [rootArg, output] = process.argv.slice(2);
if (!rootArg || !output) throw new Error('Usage: node snapshot-assets.mjs FORGE_ROOT OUTPUT');
const root = await realpath(rootArg), files = {};
for (const name of ASSET_FILES) files[name] = await sha256(path.join(root, name));
await writeFile(output, JSON.stringify({root, files}, null, 2) + '\n');
