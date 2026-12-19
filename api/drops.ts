// GET /api/drops: los drops activos, del que cierra antes al que cierra después.
import { route, CACHE } from '../lib/http.ts';
import { getDb } from '../lib/mongodb.ts';
import { COLLECTIONS, toPublicDrop } from '../lib/catalog.ts';
import type { DropsResponse } from '../lib/types.ts';

export default route({
  async GET(_req, res) {
    const db = await getDb();
    const drops = await db
      .collection(COLLECTIONS.drops)
      .find({ active: true, endsAt: { $gt: new Date() }, items: { $type: 'array' } })
      .sort({ endsAt: 1 })
      .limit(24)
      .toArray();

    const slugs = [...new Set(drops.flatMap((d) => d.items))];
    const products = slugs.length
      ? await db.collection(COLLECTIONS.products).find({ slug: { $in: slugs }, status: 'active' }).toArray()
      : [];
    const live = new Set(products.map((p) => p.slug));

    res.setHeader('Cache-Control', CACHE.live);
    res.status(200).json({
      drops: drops.filter((d) => d.items.every((s) => live.has(s))).map((d) => toPublicDrop(d, products)),
    } satisfies DropsResponse);
  },
});