// Curaduría › Página: leer y guardar los textos, zonas y ajustes del sitio.
import { readJson, HttpError } from '../http.ts';
import { COLLECTIONS } from '../catalog.ts';
import type { StoreDb } from '../documents.ts';
import type { AdminSiteResponse, SiteResponse, SiteZone } from '../types.ts';
import type { AdminModule } from './common.ts';
import { SITE_SCHEMA, SITE_DEFAULTS, readSite, validateSite, writeSite } from '../site.ts';

// No deja quitar una zona que todavía tiene piezas.
async function assertZonesKeepPieces(db: StoreDb, zones: SiteZone[]) {
  const keys = new Set(zones.map((z) => z.key));
  const used = await db.collection(COLLECTIONS.products).aggregate<{ _id: string; count: number }>([{ $group: { _id: '$category', count: { $sum: 1 } } }]).toArray();
  const orphan = used.filter((u) => !keys.has(u._id));
  if (!orphan.length) return;
  const { site } = await readSite(db);
  const label = (key: string) => site.zonas.items.find((z) => z.key === key)?.label ?? key;
  const list = orphan.map((o) => `«${label(o._id)}» (${o.count} ${o.count === 1 ? 'pieza' : 'piezas'})`).join(', ');
  throw new HttpError(409, `No se puede quitar ${list}: primero pasa sus piezas a otra zona en Piezas.`);
}

const site: AdminModule = {
  // Devuelve la configuración actual.
  async GET({ res, db }) {
    const { site, updatedAt } = await readSite(db);
    res.status(200).json({ site, updatedAt, schema: SITE_SCHEMA, defaults: SITE_DEFAULTS } satisfies AdminSiteResponse);
  },

  // Guarda la configuración.
  async PUT({ req, res, db, auth }) {
    const body = readJson(req);
    const content = validateSite(body.site);
    await assertZonesKeepPieces(db, content.zonas.items);
    const updatedAt = await writeSite(db, { content, updatedAt: body.updatedAt ?? null, userId: auth.user._id });
    res.status(200).json({ site: content, updatedAt } satisfies SiteResponse);
  },
};
export default site;
