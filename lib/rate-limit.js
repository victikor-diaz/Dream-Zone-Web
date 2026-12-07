import { HttpError } from './http.js';
import { COLLECTIONS } from './catalog.js';

export async function limit(db, key, { max, windowMs, message }) {
  const col = db.collection(COLLECTIONS.rateLimits);
  const now = new Date();
  await col.deleteOne({ _id: key, expiresAt: { $lte: now } });

  let doc;
  try {
    doc = await col.findOneAndUpdate(
      { _id: key },
      { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(now.getTime() + windowMs) } },
      { upsert: true, returnDocument: 'after' },
    );
  } catch (err) {
    if (err?.code !== 11000) throw err;
    doc = await col.findOneAndUpdate({ _id: key }, { $inc: { count: 1 } }, { returnDocument: 'after' });
  }

  if (doc && doc.count > max) {
    const minutes = Math.max(1, Math.ceil((doc.expiresAt - now) / 60000));
    throw new HttpError(429, message ?? `Demasiados intentos. Espera ${minutes} min y vuelve a probar.`);
  }
}

export function reset(db, key) {
  return db.collection(COLLECTIONS.rateLimits).deleteOne({ _id: key });
}
