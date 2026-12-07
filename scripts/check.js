// Revisa la sintaxis de todo el JavaScript del proyecto: npm run check.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOTS = ['api', 'lib', 'scripts', 'public/js'];
const SKIP = new Set(['vendor', 'node_modules']);

// Junta los .js de una carpeta y sus subcarpetas, sin las librerías de terceros.
function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return SKIP.has(entry.name) ? [] : files(path);
    return entry.name.endsWith('.js') ? [path] : [];
  });
}

const all = ROOTS.flatMap(files).sort();
const failed = all.filter((file) => {
  const run = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (run.status !== 0) console.error(`Error de sintaxis en ${file}\n${run.stderr}`);
  return run.status !== 0;
});

console.log(`${all.length - failed.length} de ${all.length} archivos sin errores de sintaxis.`);
if (failed.length) process.exit(1);
