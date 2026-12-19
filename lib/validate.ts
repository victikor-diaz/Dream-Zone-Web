// Validación de los datos que llegan de los formularios; cada función lanza 400 con un mensaje claro.
import { HttpError } from './http.ts';

// Opciones de un campo de texto.
interface TextRule {
  field: string;
  min?: number;
  max?: number;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Texto obligatorio, recortado y con límite de longitud.
export function text(value: unknown, { field, min = 1, max = 200 }: TextRule) {
  if (typeof value !== 'string') throw new HttpError(400, `Falta el campo "${field}".`);
  const clean = value.trim().replace(/\s+/g, ' ');
  if (clean.length < min) throw new HttpError(400, `"${field}" es demasiado corto.`);
  if (clean.length > max) throw new HttpError(400, `"${field}" admite máximo ${max} caracteres.`);
  return clean;
}

// Correo válido, en minúsculas.
export function email(value: unknown) {
  const clean = text(value, { field: 'correo', min: 6, max: 254 }).toLowerCase();
  if (!EMAIL_RE.test(clean)) throw new HttpError(400, 'El correo no tiene un formato válido.');
  return clean;
}

// Apodo: letras y números de cualquier idioma, con espacios y . _ - ' en medio.
const NICK_RE = /^[\p{L}\p{N}][\p{L}\p{N} ._'-]*$/u;

// Apodo opcional de la credencial, de 2 a 24 caracteres.
export function nickname(value: unknown) {
  if (value == null) return null;
  if (typeof value !== 'string') throw new HttpError(400, 'El apodo no es válido.');
  const clean = value.trim().replace(/\s+/g, ' ');
  if (!clean) return null;
  if (clean.length < 2 || clean.length > 24) throw new HttpError(400, 'El apodo va de 2 a 24 caracteres (o déjalo vacío).');
  if (!NICK_RE.test(clean)) throw new HttpError(400, "El apodo solo admite letras, números, espacios y . _ - '");
  return clean;
}

// Identificador de una pieza (slug).
export function slug(value: unknown, field = 'producto') {
  if (typeof value !== 'string' || value.length > 80 || !SLUG_RE.test(value)) {
    throw new HttpError(400, `Identificador de ${field} inválido.`);
  }
  return value;
}

// Entero dentro de un rango; si no sirve, usa el valor por defecto.
export function int(value: unknown, { min, max, fallback }: { min: number; max: number; fallback: number }) {
  const n = Number.parseInt(value as string, 10);
  if (Number.isNaN(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

const WEAK_PASSWORDS = new Set([
  '12345678', '123456789', '1234567890', '87654321', 'password', 'password1', 'contraseña', 'contrasena',
  'qwertyui', 'qwerty123', 'iloveyou', 'dreamzone', 'abcd1234', 'abc12345',
]);

// Contraseña nueva: de 8 a 128 caracteres y fuera de la lista de las más usadas.
export function password(value: unknown) {
  if (typeof value !== 'string' || !value) throw new HttpError(400, 'Escribe una contraseña.');
  if (value.length < 8) throw new HttpError(400, 'La contraseña necesita al menos 8 caracteres.');
  if (value.length > 128) throw new HttpError(400, 'La contraseña admite máximo 128 caracteres.');
  if (WEAK_PASSWORDS.has(value.toLowerCase()) || /^(.)\1+$/.test(value)) {
    throw new HttpError(400, 'Esa contraseña es de las primeras que prueba un atacante. Elige otra.');
  }
  return value;
}

// Entero dentro de un rango; a diferencia de int(), rechaza en vez de corregir.
export function wholeNumber(value: unknown, { field, min, max }: Required<TextRule>) {
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) {
    throw new HttpError(400, `"${field}" debe ser un número entero entre ${min} y ${max}.`);
  }
  return value as number;
}

// Texto opcional: vacío se guarda como null.
export function optionalText(value: unknown, { field, max }: Omit<TextRule, 'min'>) {
  if (value == null || (typeof value === 'string' && !value.trim())) return null;
  return text(value, { field, max });
}

// Valor que debe estar en una lista de opciones.
export function oneOf<T extends string>(value: unknown, list: readonly T[], field: string): T {
  if (!list.includes(value as T)) throw new HttpError(400, `"${field}" no es una opción válida.`);
  return value as T;
}

// Enlaces permitidos en la tienda: nunca javascript:, data: ni parecidos.
export const SAFE_URL_RE = /^(?:https?:\/\/[^\s<>"'`]+|mailto:[^\s<>"'`]+|tel:\+?[\d\s()-]+|#[\w-]*|\/[^\s<>"'`]*|[a-z0-9-]+\.html(?:[?#][^\s<>"'`]*)?)$/i;

// Enlace opcional: vacío se guarda como null.
export function optionalUrl(value: unknown, field: string) {
  if (value == null || (typeof value === 'string' && !value.trim())) return null;
  const clean = typeof value === 'string' ? value.trim() : '';
  if (clean.length > 300 || !SAFE_URL_RE.test(clean)) {
    throw new HttpError(400, `El enlace de "${field}" no es válido: usa https://…, mailto:, tel:, #seccion o /pagina.`);
  }
  return clean;
}
