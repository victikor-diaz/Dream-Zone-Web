// Servidor local que imita a Vercel: sirve public/, enruta /api/<nombre> a api/<nombre>.ts y recompila src/ al guardar.
import http from 'node:http';
import { networkInterfaces } from 'node:os';
import { readFile, readdir, stat } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ApiHandler, ApiRequest, ApiResponse } from '../lib/http.ts';
import { watchBrowser } from './build.ts';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PUBLIC_DIR = join(ROOT, 'public');
const API_DIR = join(ROOT, 'api');
const PORT = Number(process.env.PORT) || 3000;
const MAX_BODY = 4.5 * 1024 * 1024;

// Tipo de contenido de cada extensión.
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

// Lee las cookies de la petición.
function parseCookies(header = '') {
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

// Lee el cuerpo de la petición, con el mismo límite de 4,5 MB de Vercel.
function readBody(req: IncomingMessage) {
  return new Promise<string>((resolveBody, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('Payload too large'), { status: 413 }));
        req.destroy();
      } else {
        chunks.push(chunk);
      }
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

// Añade los helpers de Vercel Functions: req.query, req.cookies, req.body, res.status y res.json.
async function withVercelHelpers(req: ApiRequest, res: ApiResponse, url: URL) {
  req.query = Object.fromEntries(url.searchParams);
  req.cookies = parseCookies(req.headers.cookie);

  const raw = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method!) ? await readBody(req) : '';
  const isJson = (req.headers['content-type'] || '').includes('application/json');
  let parsed: unknown;
  let parseError = false;
  if (raw && isJson) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parseError = true;
    }
  }
  Object.defineProperty(req, 'body', {
    get() {
      if (parseError) throw new Error('Invalid JSON');
      return isJson ? parsed : raw || undefined;
    },
  });

  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (data) => {
    if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(data));
    return res;
  };
  res.send = (data) => {
    if (typeof data === 'object' && !Buffer.isBuffer(data)) return res.json(data);
    res.end(data);
    return res;
  };
}

// Dice si una ruta existe y es archivo o carpeta.
async function isKind(path: string, kind: 'dir' | 'file') {
  try {
    const s = await stat(path);
    return kind === 'dir' ? s.isDirectory() : s.isFile();
  } catch {
    return false;
  }
}

// Resuelve /api/a/b como Vercel: api/a/b.ts o, si no existe, un archivo dinámico api/a/[param].ts.
async function resolveApi(pathname: string) {
  const parts = pathname.slice('/api/'.length).replace(/\/$/, '').split('/');
  if (parts.some((p) => !/^[a-z0-9-]+$/.test(p))) return null;
  let current = API_DIR;
  const params: Record<string, string> = {};
  for (const [i, part] of parts.entries()) {
    const last = i === parts.length - 1;
    const exact = join(current, last ? `${part}.ts` : part);
    if (await isKind(exact, last ? 'file' : 'dir')) {
      current = exact;
      continue;
    }
    const entries = await readdir(current).catch((): string[] => []);
    const dynamic = entries.find((f) => (last ? /^\[\w+\]\.ts$/ : /^\[\w+\]$/).test(f));
    if (!dynamic) return null;
    params[dynamic.replace(/^\[|\](\.ts)?$/g, '')] = part;
    current = join(current, dynamic);
  }
  return { file: current, params };
}

// Ejecuta la función de la API que corresponde a la URL.
async function handleApi(req: ApiRequest, res: ApiResponse, url: URL) {
  const target = await resolveApi(url.pathname);
  if (!target) return notFound(res);
  await withVercelHelpers(req, res, url);
  Object.assign(req.query, target.params);
  const mod = await import(pathToFileURL(target.file).href) as { default: ApiHandler };
  await mod.default(req, res);
}

// Sirve los archivos de public/ con URLs limpias, como cleanUrls en vercel.json.
async function handleStatic(res: ServerResponse, url: URL) {
  let pathname = decodeURIComponent(url.pathname);
  if (/\.html$/i.test(pathname)) {
    const clean = pathname.replace(/(?:index)?\.html$/i, '') || '/';
    res.writeHead(308, { Location: `${clean}${url.search}` });
    return res.end();
  }
  if (pathname.endsWith('/')) pathname += 'index.html';
  else if (!extname(pathname)) pathname += '.html';
  const file = resolve(PUBLIC_DIR, `.${pathname}`);
  if (file !== PUBLIC_DIR && !file.startsWith(PUBLIC_DIR + sep)) return notFound(res);
  try {
    const data = await readFile(file);
    res.writeHead(200, {
      'Content-Type': TYPES[extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  } catch {
    await notFound(res, { page: true });
  }
}

// Sirve public/404.html para rutas que no existen, igual que Vercel.
async function notFound(res: ServerResponse, { page = false } = {}) {
  if (page) {
    try {
      const html = await readFile(join(PUBLIC_DIR, '404.html'));
      res.writeHead(404, { 'Content-Type': TYPES['.html'] });
      return res.end(html);
    } catch {
    }
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('404 — fuera de la zona');
}

// Envía cada petición a la API o a los archivos estáticos.
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url!, `http://${req.headers.host || 'localhost'}`);
  const started = Date.now();
  try {
    if (url.pathname.startsWith('/api/')) await handleApi(req as ApiRequest, res as ApiResponse, url);
    else await handleStatic(res, url);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) {
      const { status } = err as { status?: number };
      res.writeHead(status || 500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: status === 413 ? 'Petición demasiado grande.' : 'Error del servidor local.' }));
    }
  } finally {
    if (url.pathname.startsWith('/api/')) {
      console.log(`${req.method} ${url.pathname}${url.search} → ${res.statusCode} (${Date.now() - started} ms)`);
    }
  }
});

// IP de este equipo en la red local, para abrir la tienda desde el celular en el mismo wifi.
const lanUrls = () => Object.values(networkInterfaces()).flat()
  .filter((a) => a && a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
  .map((a) => `http://${a!.address}:${PORT}`);

await watchBrowser();
server.listen(PORT, () => {
  console.log(`\n  DREAM ZONE · dev → http://localhost:${PORT}`);
  for (const url of lanUrls()) console.log(`  en tu red (celular u otro PC en el mismo wifi) → ${url}`);
  if (!process.env.MONGODB_URI) {
    console.warn('  ⚠ MONGODB_URI no está definida: crea .env a partir de .env.example\n');
  }
});
