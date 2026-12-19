// Contraseñas, sesiones por cookie, códigos de recuperación, logros, arcade y borrado de cuentas.
import { randomBytes, randomInt, scrypt as scryptCb, timingSafeEqual, createHash } from 'node:crypto';
import type { BinaryLike, ScryptOptions } from 'node:crypto';
import { promisify } from 'node:util';
import type { ObjectId } from 'mongodb';
import { HttpError, appendCookie, isHttps } from './http.ts';
import type { ApiRequest, ApiResponse } from './http.ts';
import type { StoreDb, User } from './documents.ts';
import type { ArcadeGame } from './types.ts';
import { COLLECTIONS, INDEX_SIZE } from './catalog.ts';
import { seenAchievements, arcadeDay, arcadeXpFor } from './achievements.ts';

// Cuenta y sesión de la petición.
export interface Session {
  user: User;
  sessionId: string;
}
// Resultado de comprobar un código del correo.
export type CodeCheck = { ok: true } | CodeFailure;
export interface CodeFailure {
  ok: false;
  reason: 'expired' | 'wrong' | 'burned';
  left?: number;
}

const scrypt = promisify<BinaryLike, BinaryLike, number, ScryptOptions, Buffer>(scryptCb);
const KEYLEN = 64;
// Costo de scrypt para guardar las contraseñas.
const COST = { N: 32768, r: 8, p: 1 };
const MAXMEM = 64 * 1024 * 1024;

const SESSION_COOKIE = 'dz_session';
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const RESET_MS = 60 * 60 * 1000;
const CODE_MS = 15 * 60 * 1000;
// Intentos que tiene cada código de recuperación.
export const CODE_TRIES = 5;
// Las invitaciones a la curaduría duran 7 días.
export const INVITE_MS = 7 * 24 * 60 * 60 * 1000;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');

// Guarda la contraseña como hash scrypt, con el costo dentro para poder subirlo después.
export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const key = await scrypt(password.normalize('NFKC'), salt, KEYLEN, { ...COST, maxmem: MAXMEM });
  return `scrypt$${COST.N}$${COST.r}$${COST.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

// Compara una contraseña con su hash en tiempo constante.
export async function verifyPassword(password: unknown, stored: unknown) {
  const parts = typeof stored === 'string' ? stored.split('$') : [];
  if (parts.length !== 6 || parts[0] !== 'scrypt' || typeof password !== 'string') return false;
  const [, N, r, p, salt, hash] = parts;
  const expected = Buffer.from(hash, 'base64');
  const key = await scrypt(password.normalize('NFKC'), Buffer.from(salt, 'base64'), expected.length, {
    N: Number(N), r: Number(r), p: Number(p), maxmem: MAXMEM,
  });
  return timingSafeEqual(key, expected);
}

// Si el correo no existe se calcula un hash igual, así el tiempo de respuesta no revela qué cuentas hay.
let dummyHash: string | null = null;
export async function burnPasswordCheck(password: unknown) {
  dummyHash ??= await hashPassword(randomBytes(12).toString('hex'));
  await verifyPassword(String(password), dummyHash);
}

// Cookie de sesión: HttpOnly, SameSite=Lax y Secure con HTTPS.
const cookie = (req: ApiRequest, value: string, maxAge: number) =>
  `${SESSION_COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${isHttps(req) ? '; Secure' : ''}`;

// Lee el token de sesión de la cookie.
function readToken(req: ApiRequest) {
  const value = req.cookies?.[SESSION_COOKIE];
  return typeof value === 'string' && TOKEN_RE.test(value) ? value : null;
}

// Abre una sesión: guarda su huella en la base de datos y pone la cookie.
export async function startSession(db: StoreDb, req: ApiRequest, res: ApiResponse, user: Pick<User, '_id'>) {
  const token = newToken();
  const now = new Date();
  await db.collection(COLLECTIONS.sessions).insertOne({
    _id: sha256(token),
    userId: user._id,
    createdAt: now,
    expiresAt: new Date(now.getTime() + SESSION_MS),
    userAgent: String(req.headers['user-agent'] ?? '').slice(0, 200),
  });
  appendCookie(res, cookie(req, token, SESSION_MS / 1000));
}

// Cierra la sesión actual y borra la cookie.
export async function endSession(db: StoreDb, req: ApiRequest, res: ApiResponse) {
  const token = readToken(req);
  if (token) await db.collection(COLLECTIONS.sessions).deleteOne({ _id: sha256(token) });
  appendCookie(res, cookie(req, '', 0));
}

// Usuario y sesión de la cookie actual, o null.
export async function currentUser(db: StoreDb, req: ApiRequest): Promise<Session | null> {
  const token = readToken(req);
  if (!token) return null;
  const session = await db
    .collection(COLLECTIONS.sessions)
    .findOne({ _id: sha256(token), expiresAt: { $gt: new Date() } });
  if (!session) return null;
  const user = await db.collection(COLLECTIONS.users).findOne({ _id: session.userId });
  return user ? { user, sessionId: session._id } : null;
}

// Exige sesión; si no hay, lanza 401.
export async function requireUser(db: StoreDb, req: ApiRequest): Promise<Session> {
  const auth = await currentUser(db, req);
  if (!auth) throw new HttpError(401, 'Inicia sesión para continuar.');
  return auth;
}

// Exige sesión de admin; si no, lanza 401 o 403.
export async function requireAdmin(db: StoreDb, req: ApiRequest): Promise<Session> {
  const auth = await requireUser(db, req);
  if (auth.user.role !== 'admin') throw new HttpError(403, 'Solo la curaduría puede hacer esto.');
  return auth;
}

// Suma logros a la credencial; repetir uno no cambia la fecha del primer desbloqueo.
export async function unlockAchievements(db: StoreDb, userId: ObjectId, ids: string[]) {
  const now = new Date();
  const before = await db.collection(COLLECTIONS.users).findOneAndUpdate(
    { _id: userId },
    { $min: Object.fromEntries(ids.map((id) => [`achievements.${id}`, now])) },
    { returnDocument: 'before' },
  );
  if (!before) return null;
  const unlocked = ids.filter((id) => !(before.achievements?.[id] instanceof Date));
  const achievements = { ...before.achievements, ...Object.fromEntries(unlocked.map((id) => [id, now])) };
  return { user: { ...before, achievements }, unlocked };
}

// Suma piezas al registro de vistas y otorga los logros que dependen de él.
export async function recordSeen(db: StoreDb, userId: ObjectId, ids: string[]) {
  const products = db.collection(COLLECTIONS.products);
  const users = db.collection(COLLECTIONS.users);
  const real = ids.length
    ? (await products.find({ slug: { $in: ids } }, { projection: { slug: 1 } }).toArray()).map((p) => p.slug)
    : [];
  const user = real.length
    ? await users.findOneAndUpdate({ _id: userId }, { $addToSet: { seen: { $each: real } } }, { returnDocument: 'after' })
    : await users.findOne({ _id: userId });
  if (!user) return null;

  const index = await products
    .find({ status: 'active' }, { projection: { slug: 1 } })
    .sort({ createdAt: -1 })
    .limit(INDEX_SIZE)
    .toArray();
  const seen = new Set(user.seen ?? []);
  const count = index.filter((p) => seen.has(p.slug)).length;
  const earned = seenAchievements(count, index.length).filter((id) => !(user.achievements?.[id] instanceof Date));
  if (!earned.length) return { user, unlocked: [] };
  return unlockAchievements(db, userId, earned);
}

// Gasta la moneda del día (hora de Bogotá) y abre una partida; dos pestañas no la gastan dos veces.
export async function startArcade(db: StoreDb, user: User, game: ArcadeGame) {
  const users = db.collection(COLLECTIONS.users);
  const day = arcadeDay();
  const now = new Date();
  const coin = await users.findOneAndUpdate(
    { _id: user._id, 'arcade.day': { $ne: day } },
    { $set: { arcade: { day, game, state: 'playing', free: false, startedAt: now } } },
    { returnDocument: 'after' },
  );
  if (coin || user.role !== 'admin') return coin;
  return users.findOneAndUpdate(
    { _id: user._id },
    { $set: { 'arcade.game': game, 'arcade.state': 'playing', 'arcade.free': true, 'arcade.startedAt': now } },
    { returnDocument: 'after' },
  );
}

// Cierra la partida y suma su XP una sola vez; una partida libre no suma.
export async function finishArcade(db: StoreDb, userId: ObjectId, { game, score, free }: { game: ArcadeGame; score: number; free: boolean }) {
  const xp = free ? 0 : arcadeXpFor(game, score);
  const user = await db.collection(COLLECTIONS.users).findOneAndUpdate(
    { _id: userId, 'arcade.state': 'playing', 'arcade.game': game },
    { $set: { 'arcade.state': 'done', 'arcade.score': score, 'arcade.xp': xp, 'arcade.endedAt': new Date() }, $inc: { arcadeXp: xp } },
    { returnDocument: 'after' },
  );
  return user ? { user, xp } : null;
}

// Crea un enlace de un solo uso (1 hora) e invalida los anteriores de esa cuenta.
export async function createResetToken(db: StoreDb, userId: ObjectId, { ttlMs = RESET_MS }: { ttlMs?: number } = {}) {
  const token = newToken();
  const now = new Date();
  const resets = db.collection(COLLECTIONS.passwordResets);
  await resets.deleteMany({ userId });
  await resets.insertOne({ _id: sha256(token), userId, createdAt: now, expiresAt: new Date(now.getTime() + ttlMs) });
  return token;
}

// Crea un código de 6 dígitos (15 minutos, 5 intentos); en la base solo queda su huella.
export async function createResetCode(db: StoreDb, userId: ObjectId, kind = 'code') {
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const now = new Date();
  const resets = db.collection(COLLECTIONS.passwordResets);
  await resets.deleteMany({ userId, kind });
  await resets.insertOne({
    _id: sha256(newToken()), kind, userId, codeHash: sha256(`${userId}:${code}`), tries: 0,
    createdAt: now, expiresAt: new Date(now.getTime() + CODE_MS),
  });
  return code;
}

// Comprueba el código y lo consume; cada error gasta un intento.
export async function consumeResetCode(db: StoreDb, userId: ObjectId, code: string, kind = 'code'): Promise<CodeCheck> {
  const resets = db.collection(COLLECTIONS.passwordResets);
  const doc = await resets.findOne({ userId, kind, expiresAt: { $gt: new Date() } });
  if (!doc) return { ok: false, reason: 'expired' };
  const given = Buffer.from(sha256(`${userId}:${code}`));
  const want = Buffer.from(doc.codeHash!);
  if (given.length === want.length && timingSafeEqual(given, want)) {
    return (await resets.findOneAndDelete({ _id: doc._id })) ? { ok: true } : { ok: false, reason: 'expired' };
  }
  const after = await resets.findOneAndUpdate({ _id: doc._id }, { $inc: { tries: 1 } }, { returnDocument: 'after' });
  const left = CODE_TRIES - (after?.tries ?? CODE_TRIES);
  if (left > 0) return { ok: false, reason: 'wrong', left };
  await resets.deleteOne({ _id: doc._id });
  return { ok: false, reason: 'burned', left: 0 };
}

// No deja borrar la última cuenta activa de la curaduría.
export async function assertCanDelete(db: StoreDb, user: User) {
  if (user.role !== 'admin') return;
  const others = await db.collection(COLLECTIONS.users)
    .countDocuments({ role: 'admin', _id: { $ne: user._id }, passwordHash: { $exists: true } });
  if (!others) {
    throw new HttpError(409, 'Eres la única cuenta activa de la curaduría: invita a otra persona (Curaduría › Equipo) antes de borrar la tuya.');
  }
}

// Borra la credencial, sus sesiones y sus códigos; los pedidos se quedan por las normas contables.
export async function deleteAccount(db: StoreDb, user: User, { unsubscribe = false }: { unsubscribe?: boolean } = {}) {
  await assertCanDelete(db, user);
  await db.collection(COLLECTIONS.orders).updateMany({ userId: user._id }, { $set: { userId: null, accountDeletedAt: new Date() } });
  await db.collection(COLLECTIONS.sessions).deleteMany({ userId: user._id });
  await db.collection(COLLECTIONS.passwordResets).deleteMany({ userId: user._id });
  if (unsubscribe) await db.collection(COLLECTIONS.subscribers).deleteMany({ email: user.email });
  await db.collection(COLLECTIONS.storeSales).deleteMany({ userId: user._id });
  await db.collection(COLLECTIONS.users).deleteOne({ _id: user._id });
}

// Consume el enlace de un solo uso y devuelve el id de la cuenta, o null.
export async function consumeResetToken(db: StoreDb, token: unknown) {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null;
  const doc = await db
    .collection(COLLECTIONS.passwordResets)
    .findOneAndDelete({ _id: sha256(token), expiresAt: { $gt: new Date() } });
  return doc?.userId ?? null;
}
