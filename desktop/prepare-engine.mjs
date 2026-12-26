// Node's TypeScript loader needs WebAssembly. Strip types at build time so
// the shipped helper can run with --jitless and no runtime exceptions.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';

const output = process.argv[2];
function prepare(file) {
  const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  const code = file.endsWith('.ts') ? stripTypeScriptTypes(source) : source;
  writeFileSync(join(output, file.replace(/\.ts$/, '.mjs')),
    code.replace(/(\bfrom\s+['"]\.{1,2}\/[^'"]+)\.ts(['"])/g, '$1.mjs$2'));
}

for (const file of readdirSync(new URL('../src/', import.meta.url))) {
  if (file.endsWith('.ts')) prepare('src/' + file);
}
prepare('desktop/engine.mjs');
