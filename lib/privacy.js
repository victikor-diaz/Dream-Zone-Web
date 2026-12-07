import { HttpError } from './http.js';
import { COLLECTIONS } from './catalog.js';

export const POLICY_VERSION = '1.1';

export const CONSENT_REQUIRED =
  'Marca la casilla: aceptas la política de tratamiento de datos y declaras que eres mayor de edad o tienes permiso de tu representante legal.';

export function consentOf(value, now = new Date()) {
  if (value !== true) throw new HttpError(400, CONSENT_REQUIRED);
  return { policy: POLICY_VERSION, at: now };
}

export const SPECIAL_ORDER_MONTHS = 6;

export async function purgeStaleSpecialOrders(db, now = new Date()) {
  const cutoff = new Date(now);
  cutoff.setMonth(cutoff.getMonth() - SPECIAL_ORDER_MONTHS);
  await db.collection(COLLECTIONS.specialOrders).deleteMany({
    $or: [{ updatedAt: { $lt: cutoff } }, { updatedAt: { $exists: false }, createdAt: { $lt: cutoff } }],
  });
}

export const INACTIVE_YEARS = 2;
export const INACTIVE_NOTICE_DAYS = 30;

export function inactiveSince(now = new Date()) {
  const since = new Date(now);
  since.setFullYear(since.getFullYear() - INACTIVE_YEARS);
  return since;
}