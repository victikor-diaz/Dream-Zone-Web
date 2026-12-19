// Curaduría: una sola función para todos los módulos del panel; solo entran admins.
import { route, HttpError, CACHE, assertSameOrigin, queryString } from '../../lib/http.ts';
import type { ApiRequest, ApiResponse, Method } from '../../lib/http.ts';
import type { AdminModule } from '../../lib/admin/common.ts';
import { getDb } from '../../lib/mongodb.ts';
import { requireAdmin } from '../../lib/auth.ts';
import products from '../../lib/admin/products.ts';
import site from '../../lib/admin/site.ts';
import drops from '../../lib/admin/drops.ts';
import inbox from '../../lib/admin/inbox.ts';
import team from '../../lib/admin/team.ts';
import orders from '../../lib/admin/orders.ts';
import sala from '../../lib/admin/sala.ts';

// Cada módulo exporta sus métodos GET, POST, PUT o DELETE.
const RESOURCES: Record<string, AdminModule> = { products, site, drops, orders, sala, inbox, team };

// Busca el módulo de la URL, exige sesión de admin y llama al método pedido.
async function dispatch(req: ApiRequest, res: ApiResponse) {
  res.setHeader('Cache-Control', CACHE.none);
  const name = queryString(req, 'resource');
  const resource = name && Object.hasOwn(RESOURCES, name) ? RESOURCES[name] : null;
  if (!resource) throw new HttpError(404, 'Módulo desconocido.');
  const handler = resource[req.method as Method];
  if (!handler) {
    res.setHeader('Allow', Object.keys(resource).join(', '));
    throw new HttpError(405, 'Método no permitido.');
  }
  if (req.method !== 'GET') assertSameOrigin(req);
  const db = await getDb();
  const auth = await requireAdmin(db, req);
  await handler({ req, res, db, auth });
}

export default route({ GET: dispatch, POST: dispatch, PUT: dispatch, DELETE: dispatch });