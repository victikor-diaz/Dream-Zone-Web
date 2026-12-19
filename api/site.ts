// GET /api/site: textos, zonas y colores de la página, que edita la curaduría.
import { route, CACHE } from '../lib/http.ts';
import { getDb } from '../lib/mongodb.ts';
import { readSite } from '../lib/site.ts';
import type { SiteResponse } from '../lib/types.ts';

export default route({
  async GET(_req, res) {
    const db = await getDb();
    const { site, updatedAt } = await readSite(db);
    res.setHeader('Cache-Control', CACHE.public);
    res.status(200).json({ site, updatedAt } satisfies SiteResponse);
  },
});