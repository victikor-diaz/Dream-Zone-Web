// GET /api/health: comprueba que la función llega a MongoDB.
import { route, CACHE } from '../lib/http.ts';
import { getDb } from '../lib/mongodb.ts';

export default route({
  async GET(_req, res) {
    const db = await getDb();
    await db.command({ ping: 1 });
    res.setHeader('Cache-Control', CACHE.none);
    res.status(200).json({ ok: true, db: db.databaseName });
  },
});
