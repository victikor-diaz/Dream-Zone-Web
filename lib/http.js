export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const CACHE = {
  public: 'public, max-age=0, s-maxage=60, stale-while-revalidate=300',
  live: 'public, max-age=0, s-maxage=10, stale-while-revalidate=30',
  none: 'private, no-store',
};

export function route(handlers) {
  const allowed = Object.keys(handlers).join(', ');
  return async function handler(req, res) {
    const fn = handlers[req.method];
    if (!fn) {
      res.setHeader('Allow', allowed);
      res.setHeader('Cache-Control', CACHE.none);
      return res.status(405).json({ error: 'Método no permitido.' });
    }
    try {
      await fn(req, res);
    } catch (err) {
      res.setHeader('Cache-Control', CACHE.none);
      if (err instanceof HttpError) {
        return res.status(err.status).json({ error: err.message });
      }
      if (err?.code === 'DZ_CONFIG') {
        console.error('[api] configuración:', err.message);
        return res.status(503).json({ error: 'La base de datos no está configurada.' });
      }
      console.error(`[api] ${req.method} ${req.url}`, err);
      return res.status(500).json({ error: 'Error interno. Intenta de nuevo en un momento.' });
    }
  };
}

export function readJson(req) {
  let body;
  try {
    body = req.body;
  } catch {
    throw new HttpError(400, 'El cuerpo de la petición no es JSON válido.');
  }
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      throw new HttpError(400, 'El cuerpo de la petición no es JSON válido.');
    }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Se esperaba un objeto JSON.');
  }
  return body;
}

export function queryString(req, name) {
  const value = req.query?.[name];
  return typeof value === 'string' ? value : undefined;
}

export function isHttps(req) {
  return req.headers['x-forwarded-proto'] === 'https' || Boolean(process.env.VERCEL);
}

export function appendCookie(res, cookie) {
  const prev = res.getHeader('Set-Cookie');
  const list = prev ? (Array.isArray(prev) ? prev : [String(prev)]) : [];
  res.setHeader('Set-Cookie', [...list, cookie]);
}

export function assertSameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return;
  const host = req.headers['x-forwarded-host'] ?? req.headers.host;
  let originHost = null;
  try {
    originHost = new URL(origin).host;
  } catch {
  }
  if (!host || originHost !== host) throw new HttpError(403, 'Origen no permitido.');
}

export function clientIp(req) {
  const forwarded = req.headers['x-real-ip'] ?? String(req.headers['x-forwarded-for'] ?? '').split(',')[0];
  return forwarded.trim() || req.socket?.remoteAddress || 'desconocida';
}
