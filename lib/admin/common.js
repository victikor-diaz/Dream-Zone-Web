// Utilidades que comparten los módulos de la curaduría.
import { ObjectId } from 'mongodb';
import { HttpError, queryString } from '../http.js';

// Lee y valida el id que viene en la URL.
export function idParam(req, what) {
  const id = queryString(req, 'id');
  if (!id || !/^[0-9a-f]{24}$/.test(id)) throw new HttpError(400, `Identificador de ${what} inválido.`);
  return new ObjectId(id);
}

// Si otra persona guardó mientras editabas, rechaza el cambio para no pisar su trabajo.
export function assertFresh(prev, body, message) {
  if (body.updatedAt && prev.updatedAt && body.updatedAt !== prev.updatedAt.toISOString()) {
    throw new HttpError(409, message);
  }
}

// Valida una fecha que viene de un formulario.
export function dateField(value, field) {
  if (typeof value !== 'string' || !value) throw new HttpError(400, `Falta la fecha de ${field}.`);
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw new HttpError(400, `La fecha de ${field} no es válida.`);
  return d;
}

// Convierte un texto en un identificador para URLs (slug).
export const slugify = (s, fallback) => String(s)
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  .slice(0, 60).replace(/-+$/, '') || fallback;