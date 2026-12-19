// Carga índices y datos de ejemplo en MongoDB: npm run seed (sin pisar lo editado) o npm run seed:fresh (borra y recrea piezas y drops).
import { getDb, closeDb } from '../lib/mongodb.ts';
import { ensureIndexes } from '../lib/indexes.ts';
import { COLLECTIONS } from '../lib/catalog.ts';
import { products, drop } from './seed-data.ts';

const fresh = process.argv.includes('--fresh');

// Crea los índices e inserta las piezas y el drop que falten.
async function main() {
  const db = await getDb();
  console.log(`> conectado a "${db.databaseName}"${fresh ? ' (modo --fresh)' : ''}`);

  if (fresh) {
    for (const name of [COLLECTIONS.products, COLLECTIONS.media, COLLECTIONS.drops]) {
      await db.collection(name).deleteMany({});
    }
    console.log('> products (con sus imágenes) y drops vaciados');
  }

  await ensureIndexes(db);
  console.log('> índices listos');

  const productOps = products.map((fields) => ({
    updateOne: {
      filter: { slug: fields.slug },
      update: { $setOnInsert: { ...fields, updatedAt: new Date() } },
      upsert: true,
    },
  }));
  const p = await db.collection(COLLECTIONS.products).bulkWrite(productOps);
  console.log(`> productos: ${p.upsertedCount} nuevos (los existentes no se tocan)`);

  const { code, ...dropFields } = drop();
  const now = new Date();
  await db.collection(COLLECTIONS.drops).updateOne(
    { code },
    { $setOnInsert: { code, ...dropFields, createdAt: now, updatedAt: now } },
    { upsert: true },
  );
  console.log(`> drop #${dropFields.number} listo`);
}

main()
  .then(() => console.log('> seed completo'))
  .catch((err) => {
    console.error('> seed falló:', (err as Error).message);
    process.exitCode = 1;
  })
  .finally(closeDb);
