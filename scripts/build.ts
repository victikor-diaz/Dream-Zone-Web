// Compila los scripts del navegador: cada src/<página>.ts sale como public/js/<página>.js. Lo usan npm run build y el servidor local.
import { build, context } from 'esbuild';
import type { BuildOptions } from 'esbuild';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const SRC = join(ROOT, 'src');

// Los .d.ts solo tienen tipos: no son páginas.
const entryPoints = readdirSync(SRC)
  .filter((file) => file.endsWith('.ts') && !file.endsWith('.d.ts'))
  .map((file) => join(SRC, file));

const options: BuildOptions = {
  entryPoints,
  outdir: join(ROOT, 'public', 'js'),
  bundle: true,
  format: 'iife',
  target: 'es2022',
  charset: 'utf8',
  logLevel: 'warning',
};

// Compila y vuelve a compilar cada vez que se guarda un archivo de src/.
export async function watchBrowser() {
  const ctx = await context({ ...options, sourcemap: 'inline' });
  await ctx.rebuild();
  await ctx.watch();
}

// Al ejecutarlo directamente deja la versión final, minificada.
if (import.meta.main) {
  await build({ ...options, minify: true });
  console.log(`> ${entryPoints.length} scripts del navegador listos en public/js`);
}
