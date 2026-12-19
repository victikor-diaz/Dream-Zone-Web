// Límite de intentos guardado en MongoDB, para frenar ataques de fuerza bruta.
import { HttpError } from './http.ts';
import type { CodedError } from './http.ts';
import type { StoreDb } from './documents.ts';
import { COLLECTIONS } from './catalog.ts';

// Suma un intento a la llave; lanza 429 si se pasa del máximo en la ventana de tiempo.
export async function limit(db: StoreDb, key: string, { max, windowMs, message }: { max: number; windowMs: number; message?: string }) {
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
    if ((err as CodedError)?.code !== 11000) throw err;
    doc = await col.findOneAndUpdate({ _id: key }, { $inc: { count: 1 } }, { returnDocument: 'after' });
  }

  if (doc && doc.count > max) {
    const minutes = Math.max(1, Math.ceil((Number(doc.expiresAt) - Number(now)) / 60000));
    throw new HttpError(429, message ?? `Demasiados intentos. Espera ${minutes} min y vuelve a probar.`);
  }
}

// Olvida los intentos de la llave, por ejemplo tras iniciar sesión bien.
export function reset(db: StoreDb, key: string) {
  return db.collection(COLLECTIONS.rateLimits).deleteOne({ _id: key });
}
