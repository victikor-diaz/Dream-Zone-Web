// Lista de aviso de drops: alta con el correo y baja con el enlace que trae cada correo.
import { route, readJson, CACHE, queryString, clientIp } from '../lib/http.ts';
import type { CodedError } from '../lib/http.ts';
import { getDb } from '../lib/mongodb.ts';
import { email } from '../lib/validate.ts';
import { limit } from '../lib/rate-limit.ts';
import { COLLECTIONS } from '../lib/catalog.ts';
import { newSubscriberToken } from '../lib/newsletter.ts';
import { consentOf } from '../lib/privacy.ts';

const TOKEN_RE = /^[A-Za-z0-9_-]{24}$/;

// Da de baja con el token del enlace; si ya no existe, tampoco falla.
async function unsubscribe(token?: string) {
  if (!TOKEN_RE.test(token ?? '')) return false;
  const db = await getDb();
  const { deletedCount } = await db.collection(COLLECTIONS.subscribers).deleteOne({ token });
  return deletedCount > 0;
}

// POST suscribe un correo a los avisos de drops; GET con ?baja= borra la suscripción.
export default route({
  async GET(req, res) {
    res.setHeader('Cache-Control', CACHE.none);
    const done = await unsubscribe(queryString(req, 'baja'));
    res.statusCode = 303;
    res.setHeader('Location', `/?baja=${done ? 'ok' : 'ya'}#correo`);
    res.end();
  },

  async POST(req, res) {
    res.setHeader('Cache-Control', CACHE.none);
    const baja = queryString(req, 'baja');
    if (baja !== undefined && baja !== null) {
      await unsubscribe(baja);
      return res.status(200).json({ ok: true });
    }
    const body = readJson(req);

    if (typeof body.website === 'string' && body.website.trim()) {
      return res.status(201).json({ ok: true });
    }

    const address = email(body.email);
    const consent = consentOf(body.consent);
    const db = await getDb();
    // Máximo 5 altas por hora desde la misma conexión, para que nadie llene la lista con correos ajenos.
    await limit(db, `subscribe:${clientIp(req)}`, { max: 5, windowMs: 60 * 60 * 1000 });
    try {
      await db.collection(COLLECTIONS.subscribers).insertOne({
        email: address,
        source: 'home',
        token: newSubscriberToken(),
        consent,
        createdAt: new Date(),
      });
    } catch (err) {
      if ((err as CodedError)?.code === 11000) return res.status(200).json({ ok: true, already: true });
      throw err;
    }
    res.status(201).json({ ok: true });
  },
});
