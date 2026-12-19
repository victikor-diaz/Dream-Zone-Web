// Utilidades HTTP de la API: errores, caché, cookies, lectura del cuerpo y protección CSRF.
import type { IncomingMessage, ServerResponse } from 'node:http';

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

// Petición y respuesta con los ayudantes que les añaden Vercel y el servidor local.
export interface ApiRequest extends IncomingMessage {
  query: Record<string, string | string[] | undefined>;
  cookies: Record<string, string | undefined>;
  body: unknown;
}
export interface ApiResponse extends ServerResponse {
  status(code: number): ApiResponse;
  json(data: unknown): ApiResponse;
  send(data: unknown): ApiResponse;
}
export type ApiHandler = (req: ApiRequest, res: ApiResponse) => unknown;
export type JsonBody = Record<string, unknown>;

// Errores de Node, MongoDB y nodemailer, que traen un código.
export interface CodedError extends Error {
  code?: string | number;
}

// Error con código HTTP que se le muestra al usuario tal cual.
export class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// Cabeceras de caché de cada tipo de respuesta.
export const CACHE = {
  public: 'public, max-age=0, s-maxage=60, stale-while-revalidate=300',
  live: 'public, max-age=0, s-maxage=10, stale-while-revalidate=30',
  none: 'private, no-store',
};

// Envuelve los handlers por método: responde 405 a los demás y convierte los errores en JSON sin detalles internos.
export function route(handlers: Partial<Record<Method, ApiHandler>>) {
  const allowed = Object.keys(handlers).join(', ');
  return async function handler(req: ApiRequest, res: ApiResponse) {
    const fn = handlers[req.method as Method];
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
      if ((err as CodedError)?.code === 'DZ_CONFIG') {
        console.error('[api] configuración:', (err as Error).message);
        return res.status(503).json({ error: 'La base de datos no está configurada.' });
      }
      console.error(`[api] ${req.method} ${req.url}`, err);
      return res.status(500).json({ error: 'Error interno. Intenta de nuevo en un momento.' });
    }
  };
}

// Devuelve el cuerpo JSON como objeto, o lanza 400.
export function readJson(req: ApiRequest): JsonBody {
  let body: unknown;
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
  return body as JsonBody;
}

// Lee un parámetro de la URL como texto único.
export function queryString(req: Pick<ApiRequest, 'query'>, name: string) {
  const value = req.query?.[name];
  return typeof value === 'string' ? value : undefined;
}

// Dice si la petición llegó por HTTPS; decide si las cookies van con Secure.
export function isHttps(req: ApiRequest) {
  return req.headers['x-forwarded-proto'] === 'https' || Boolean(process.env.VERCEL);
}

// Añade una cookie sin pisar las que la respuesta ya lleve.
export function appendCookie(res: ApiResponse, cookie: string) {
  const prev = res.getHeader('Set-Cookie');
  const list = prev ? (Array.isArray(prev) ? prev : [String(prev)]) : [];
  res.setHeader('Set-Cookie', [...list, cookie]);
}

// Contra CSRF: si el navegador manda Origin, tiene que ser este mismo sitio.
export function assertSameOrigin(req: ApiRequest) {
  const origin = req.headers.origin;
  if (!origin) return;
  const host = req.headers['x-forwarded-host'] ?? req.headers.host;
  let originHost: string | null = null;
  try {
    originHost = new URL(origin).host;
  } catch {
  }
  if (!host || originHost !== host) throw new HttpError(403, 'Origen no permitido.');
}

// IP del visitante, tomada de las cabeceras que fija el proxy de Vercel.
export function clientIp(req: ApiRequest) {
  const forwarded = req.headers['x-real-ip'] ?? String(req.headers['x-forwarded-for'] ?? '').split(',')[0];
  return (forwarded as string).trim() || req.socket?.remoteAddress || 'desconocida';
}
