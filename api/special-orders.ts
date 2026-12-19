// Encargos de «cazadores de reliquias»: alguien pide una pieza y se le responde por WhatsApp.
import { randomBytes } from 'node:crypto';
import { route, readJson, CACHE, HttpError, assertSameOrigin, clientIp } from '../lib/http.ts';
import type { CodedError } from '../lib/http.ts';
import { getDb } from '../lib/mongodb.ts';
import { text } from '../lib/validate.ts';
import { COLLECTIONS } from '../lib/catalog.ts';
import { limit } from '../lib/rate-limit.ts';
import { consentOf, purgeStaleSpecialOrders } from '../lib/privacy.ts';

// Código corto del encargo, por ejemplo DZ-3FA9C1.
const newCode = () => `DZ-${randomBytes(3).toString('hex').toUpperCase()}`;

// Valida un celular colombiano: 10 dígitos que empiezan por 3; acepta espacios, guiones y +57.
export function whatsappNumber(value: unknown) {
  const digits = String(value ?? '').replace(/[\s().-]/g, '').replace(/^\+?57(?=3\d{9}$)/, '');
  if (!/^3\d{9}$/.test(digits)) throw new HttpError(400, 'Escribe tu WhatsApp: un celular de 10 dígitos que empiece por 3.');
  return digits;
}

// POST guarda el encargo con la pieza, el WhatsApp y el consentimiento.
export default route({
  async POST(req, res) {
    res.setHeader('Cache-Control', CACHE.none);
    assertSameOrigin(req);
    const body = readJson(req);
    const piece = text(body.piece, { field: 'pieza', min: 3, max: 200 });
    const whatsapp = whatsappNumber(body.whatsapp);
    const consent = consentOf(body.consent);

    const db = await getDb();
    await limit(db, `encargo:${clientIp(req)}`, { max: 8, windowMs: 60 * 60 * 1000, message: 'Ya enviaste varias fichas. Espera un rato o escríbenos directo por WhatsApp.' });
    await purgeStaleSpecialOrders(db);
    const orders = db.collection(COLLECTIONS.specialOrders);

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const code = newCode();
      try {
        await orders.insertOne({ code, piece, whatsapp, status: 'nuevo', consent, createdAt: new Date() });
        return res.status(201).json({ code });
      } catch (err) {
        if ((err as CodedError)?.code !== 11000) throw err;
      }
    }
    throw new Error('No se pudo generar un código único para la solicitud');
  },
});
