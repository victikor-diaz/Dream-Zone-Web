// Política de datos: versión vigente, consentimiento y plazos para borrar datos viejos.
import { HttpError } from './http.js';
import { COLLECTIONS } from './catalog.js';

// Versión de la política; se sube junto con privacidad.html cada vez que cambia el texto.
export const POLICY_VERSION = '1.1';

// Mensaje cuando falta aceptar la política.
export const CONSENT_REQUIRED =
  'Marca la casilla: aceptas la política de tratamiento de datos y declaras que eres mayor de edad o tienes permiso de tu representante legal.';

// Convierte la casilla marcada en { policy, at } para guardar con el dato; sin ella, lanza 400.
export function consentOf(value, now = new Date()) {
  if (value !== true) throw new HttpError(400, CONSENT_REQUIRED);
  return { policy: POLICY_VERSION, at: now };
}

// Los encargos sin novedad se borran a los 6 meses.
export const SPECIAL_ORDER_MONTHS = 6;

// Borra los encargos sin novedad en los últimos 6 meses.
export async function purgeStaleSpecialOrders(db, now = new Date()) {
  const cutoff = new Date(now);
  cutoff.setMonth(cutoff.getMonth() - SPECIAL_ORDER_MONTHS);
  await db.collection(COLLECTIONS.specialOrders).deleteMany({
    $or: [{ updatedAt: { $lt: cutoff } }, { updatedAt: { $exists: false }, createdAt: { $lt: cutoff } }],
  });
}

// Una credencial sin uso en 2 años se avisa y, 30 días después, se borra.
export const INACTIVE_YEARS = 2;
export const INACTIVE_NOTICE_DAYS = 30;

// Fecha desde la que una credencial cuenta como inactiva.
export function inactiveSince(now = new Date()) {
  const since = new Date(now);
  since.setFullYear(since.getFullYear() - INACTIVE_YEARS);
  return since;
}