// Cuentas: registro, sesión, recuperar contraseña, logros, arcade y borrar la credencial.
import { waitUntil } from '@vercel/functions';
import { route, readJson, HttpError, CACHE, assertSameOrigin, clientIp, queryString } from '../../lib/http.ts';
import type { ApiRequest, ApiResponse, CodedError, JsonBody } from '../../lib/http.ts';
import { getDb } from '../../lib/mongodb.ts';
import { text, email, password, nickname, slug, wholeNumber, oneOf } from '../../lib/validate.ts';
import { COLLECTIONS, INDEX_SIZE, toPublicUser } from '../../lib/catalog.ts';
import {
  hashPassword, verifyPassword, burnPasswordCheck, startSession, endSession,
  currentUser, requireUser, createResetCode, consumeResetCode, consumeResetToken, unlockAchievements, recordSeen,
  startArcade, finishArcade, assertCanDelete, deleteAccount,
} from '../../lib/auth.ts';
import type { CodeCheck, CodeFailure } from '../../lib/auth.ts';
import type { StoreDb, User, UserDoc } from '../../lib/documents.ts';
import type { ArcadeGame, AvatarColor, ProgressResponse, UserResponse } from '../../lib/types.ts';
import { ACHIEVEMENTS, ACHIEVEMENT_IDS, AVATAR_COLORS, AVATAR_COLOR_LEVEL, AVATAR_COLOR_ACHIEVEMENT, ARCADE_GAMES, progressOf } from '../../lib/achievements.ts';
import { limit, reset as forgetAttempts } from '../../lib/rate-limit.ts';
import { sendMail, resetCodeEmail, passwordCodeEmail, deleteCodeEmail } from '../../lib/mailer.ts';
import { consentOf } from '../../lib/privacy.ts';

// Lo que recibe cada acción POST, con el cuerpo ya leído.
interface AuthContext {
  req: ApiRequest;
  res: ApiResponse;
  body: JsonBody;
  db: StoreDb;
}

const MIN = 60 * 1000;
// Llave del límite de intentos de inicio de sesión de cada correo.
const loginKey = (address: string) => `login:email:${address}`;

// Envía el código de recuperación si la cuenta existe; corre después de responder.
async function sendResetCode(db: StoreDb, _req: ApiRequest, address: string) {
  try {
    const user = await db.collection(COLLECTIONS.users).findOne({ email: address });
    if (!user) return;
    const code = await createResetCode(db, user._id);
    try {
      await sendMail({ to: user.email, ...resetCodeEmail({ name: user.name, code }) });
    } catch (err) {
      if ((err as CodedError).code === 'DZ_MAIL_OFF' && !process.env.VERCEL) {
        console.log(`\n  [correo sin configurar] código de recuperación para ${user.email}: ${code}\n`);
      } else {
        console.error('[auth] no se pudo enviar el correo de recuperación:', (err as Error).message);
      }
    }
  } catch (err) {
    console.error('[auth] recuperación falló:', err);
  }
}

// Mensaje para cada motivo por el que un código no sirve.
const CODE_ERRORS: Partial<Record<CodeFailure['reason'], string>> = {
  expired: 'Ese código venció o ya se usó. Pide uno nuevo.',
  burned: 'Demasiados intentos con ese código. Pide uno nuevo.',
};
// Mensaje de error de un código, con los intentos que quedan.
const codeError = (check: CodeFailure) => CODE_ERRORS[check.reason] ?? `Ese código no es. Te ${check.left === 1 ? 'queda 1 intento' : `quedan ${check.left} intentos`}.`;
const DELETE_PHRASE = 'BORRAR';

// Acciones POST: cada una responde en /api/auth/<acción>.
const POST_ACTIONS: Record<string, (ctx: AuthContext) => Promise<unknown>> = {
  // Crea la cuenta y abre sesión; sin aceptar la política no se crea nada.
  async register({ req, res, body, db }) {
    await limit(db, `register:${clientIp(req)}`, { max: 10, windowMs: 60 * MIN });
    const name = text(body.name, { field: 'nombre', min: 2, max: 60 });
    const address = email(body.email);
    const pass = password(body.password);
    const consent = consentOf(body.consent);

    const users = db.collection(COLLECTIONS.users);
    const taken = 'Ya existe una credencial con ese correo. Entra o recupera tu contraseña.';
    if (await users.findOne({ email: address }, { projection: { _id: 1 } })) throw new HttpError(409, taken);

    const now = new Date();
    const user: UserDoc = {
      email: address, name, role: 'customer', passwordHash: await hashPassword(pass),
      createdAt: now, updatedAt: now, passwordChangedAt: now, lastLoginAt: now,
      achievements: { credencial: now },
      consent,
    };
    try {
      await users.insertOne(user);
    } catch (err) {
      if ((err as CodedError)?.code === 11000) throw new HttpError(409, taken);
      throw err;
    }
    await startSession(db, req, res, user as User);
    res.status(201).json({ user: toPublicUser(user) });
  },

  // Abre sesión; el error es el mismo si falla el correo o la contraseña.
  async login({ req, res, body, db }) {
    const address = email(body.email);
    const pass = typeof body.password === 'string' ? body.password : '';
    if (!pass) throw new HttpError(400, 'Escribe tu contraseña.');
    await limit(db, `login:ip:${clientIp(req)}`, { max: 30, windowMs: 15 * MIN });
    await limit(db, loginKey(address), { max: 8, windowMs: 15 * MIN });

    const users = db.collection(COLLECTIONS.users);
    const user = await users.findOne({ email: address });
    const ok = pass.length <= 128 && user?.passwordHash
      ? await verifyPassword(pass, user.passwordHash)
      : (await burnPasswordCheck(pass), false);
    if (!ok) throw new HttpError(401, 'Correo o contraseña incorrectos.');

    await forgetAttempts(db, loginKey(address));
    await users.updateOne({ _id: user!._id }, { $set: { lastLoginAt: new Date() } });
    await startSession(db, req, res, user!);
    res.status(200).json({ user: toPublicUser(user!) } satisfies UserResponse);
  },

  // Cierra la sesión actual.
  async logout({ req, res, db }) {
    await endSession(db, req, res);
    res.status(200).json({ ok: true });
  },

  // Manda un código de 6 dígitos al correo; responde lo mismo exista o no la cuenta.
  async forgot({ req, res, body, db }) {
    const address = email(body.email);
    await limit(db, `forgot:ip:${clientIp(req)}`, { max: 10, windowMs: 60 * MIN });
    await limit(db, `forgot:email:${address}`, {
      max: 3, windowMs: 60 * MIN,
      message: 'Ya pediste varios códigos para ese correo. Revisa tu bandeja (y spam) o espera una hora.',
    });
    waitUntil(sendResetCode(db, req, address));
    res.status(200).json({ ok: true });
  },

  // Con el código del correo cambia la contraseña, cierra todas las sesiones y abre una nueva.
  async reset({ req, res, body, db }) {
    await limit(db, `reset:ip:${clientIp(req)}`, { max: 20, windowMs: 60 * MIN });
    const pass = password(body.password);
    const name = typeof body.name === 'string' && body.name.trim() ? text(body.name, { field: 'nombre', min: 2, max: 60 }) : null;
    let userId;
    if (body.code !== undefined) {
      const address = email(body.email);
      await limit(db, `reset:email:${address}`, { max: 15, windowMs: 60 * MIN });
      const code = String(body.code ?? '').replace(/\D/g, '');
      if (code.length !== 6) throw new HttpError(400, 'El código tiene 6 dígitos: revísalo en el correo.');
      const found = await db.collection(COLLECTIONS.users).findOne({ email: address }, { projection: { _id: 1 } });
      const check: CodeCheck = found ? await consumeResetCode(db, found._id, code) : { ok: false, reason: 'expired' };
      if (!check.ok) throw new HttpError(400, codeError(check));
      userId = found!._id;
    } else {
      userId = await consumeResetToken(db, body.token);
      if (!userId) throw new HttpError(400, 'El enlace venció o ya se usó. Pide uno nuevo.');
    }

    const now = new Date();
    const set: Partial<UserDoc> = { passwordHash: await hashPassword(pass), passwordChangedAt: now, updatedAt: now, lastLoginAt: now };
    if (name) set.name = name;
    const user = await db.collection(COLLECTIONS.users).findOneAndUpdate(
      { _id: userId },
      { $set: set },
      { returnDocument: 'after' },
    );
    if (!user) throw new HttpError(400, 'El enlace venció o ya se usó. Pide uno nuevo.');

    await db.collection(COLLECTIONS.sessions).deleteMany({ userId });
    await db.collection(COLLECTIONS.passwordResets).deleteMany({ userId });
    await forgetAttempts(db, loginKey(user.email));
    await startSession(db, req, res, user);
    res.status(200).json({ user: toPublicUser(user) });
  },

  // Cambia la contraseña con sesión; cierra las demás sesiones y deja abierta esta.
  async password({ req, res, body, db }) {
    const { user, sessionId } = await requireUser(db, req);
    if (body.step === 'code') {
      await limit(db, `forgot:email:${user.email}`, {
        max: 3, windowMs: 60 * MIN,
        message: 'Ya pediste varios códigos. Revisa tu bandeja (y spam) o espera una hora.',
      });
      const code = await createResetCode(db, user._id);
      try {
        await sendMail({ to: user.email, ...passwordCodeEmail({ name: user.name, code }) });
      } catch (err) {
        if ((err as CodedError).code === 'DZ_MAIL_OFF' && !process.env.VERCEL) {
          console.log(`\n  [correo sin configurar] código para cambiar la contraseña de ${user.email}: ${code}\n`);
        } else {
          console.error('[auth] no se pudo enviar el código para cambiar la contraseña:', (err as Error).message);
          throw new HttpError(503, 'No pudimos enviarte el código. Intenta de nuevo en unos minutos.');
        }
      }
      res.status(200).json({ ok: true, email: user.email });
      return;
    }

    await limit(db, `password:${user._id}`, { max: 8, windowMs: 15 * MIN });
    const withCode = body.code !== undefined;
    let next;
    if (withCode) {
      next = password(body.password);
      const code = String(body.code ?? '').replace(/\D/g, '');
      if (code.length !== 6) throw new HttpError(400, 'El código tiene 6 dígitos: revísalo en tu correo.');
      const check = await consumeResetCode(db, user._id, code);
      if (!check.ok) throw new HttpError(400, codeError(check));
    } else {
      const current = typeof body.current === 'string' ? body.current : '';
      if (!(await verifyPassword(current, user.passwordHash))) {
        throw new HttpError(400, 'Tu contraseña actual no coincide.');
      }
      next = password(body.password);
    }
    const now = new Date();
    await db.collection(COLLECTIONS.users).updateOne(
      { _id: user._id },
      { $set: { passwordHash: await hashPassword(next), passwordChangedAt: now, updatedAt: now } },
    );
    await db.collection(COLLECTIONS.sessions).deleteMany({ userId: user._id, _id: { $ne: sessionId } });
    if (withCode) await forgetAttempts(db, loginKey(user.email));
    res.status(200).json({ ok: true });
  },

  // Suma a la credencial los logros desbloqueados en el navegador.
  async achievements({ req, res, body, db }) {
    const { user } = await requireUser(db, req);
    await limit(db, `achievements:${user._id}`, { max: 60, windowMs: 15 * MIN });
    const ids = Array.isArray(body.ids) ? [...new Set(body.ids)] : [];
    if (!ids.length || ids.length > ACHIEVEMENTS.length || !ids.every((id) => ACHIEVEMENT_IDS.has(id))) {
      throw new HttpError(400, 'Logro desconocido.');
    }
    const result = await unlockAchievements(db, user._id, ids);
    if (!result) throw new HttpError(401, 'Inicia sesión para continuar.');
    res.status(200).json({ user: toPublicUser(result.user), unlocked: result.unlocked } satisfies ProgressResponse);
  },

  // Suma al registro de la credencial las piezas vistas en el visor.
  async seen({ req, res, body, db }) {
    const { user } = await requireUser(db, req);
    await limit(db, `seen:${user._id}`, { max: 120, windowMs: 15 * MIN });
    if (!Array.isArray(body.ids) || body.ids.length > INDEX_SIZE) throw new HttpError(400, 'Lista de piezas inválida.');
    const ids = [...new Set(body.ids)].map((id) => slug(id, 'pieza'));
    const result = await recordSeen(db, user._id, ids);
    if (!result) throw new HttpError(401, 'Inicia sesión para continuar.');
    res.status(200).json({ user: toPublicUser(result.user), unlocked: result.unlocked } satisfies ProgressResponse);
  },

  // Arcade: gasta la moneda del día al empezar y guarda el puntaje y el XP al terminar.
  async arcade({ req, res, body, db }) {
    const { user } = await requireUser(db, req);
    await limit(db, `arcade:${user._id}`, { max: user.role === 'admin' ? 120 : 20, windowMs: 15 * MIN });
    if (body.step === 'start') {
      const game = oneOf(body.game ?? 'breakout', Object.keys(ARCADE_GAMES) as ArcadeGame[], 'juego');
      const saved = await startArcade(db, user, game);
      if (!saved) throw new HttpError(409, 'Ya usaste la moneda de hoy. Vuelve mañana por otra.');
      return res.status(200).json({ user: toPublicUser(saved) });
    }
    if (body.step === 'finish') {
      const game = user.arcade?.game ?? 'breakout';
      const score = wholeNumber(body.score, { field: 'puntaje', min: 0, max: ARCADE_GAMES[game].max });
      const result = await finishArcade(db, user._id, { game, score, free: Boolean(user.arcade?.free) });
      if (!result) throw new HttpError(409, 'No hay ninguna partida en curso.');
      return res.status(200).json({ user: toPublicUser(result.user), xp: result.xp });
    }
    throw new HttpError(400, 'Paso del arcade desconocido.');
  },

  // Borra la credencial en tres pasos: contraseña, código del correo y confirmación final.
  async delete({ req, res, body, db }) {
    const { user } = await requireUser(db, req);
    await limit(db, `delete:${user._id}`, { max: 12, windowMs: 60 * MIN });
    if (body.step === 'start') {
      const pass = typeof body.password === 'string' ? body.password : '';
      if (!pass) throw new HttpError(400, 'Escribe tu contraseña.');
      if (!(await verifyPassword(pass, user.passwordHash))) throw new HttpError(400, 'Esa no es tu contraseña.');
      await assertCanDelete(db, user);
      const code = await createResetCode(db, user._id, 'delete');
      try {
        await sendMail({ to: user.email, ...deleteCodeEmail({ name: user.name, code }) });
      } catch (err) {
        if ((err as CodedError).code === 'DZ_MAIL_OFF' && !process.env.VERCEL) {
          console.log(`\n  [correo sin configurar] código para borrar la credencial de ${user.email}: ${code}\n`);
        } else {
          console.error('[auth] no se pudo enviar el código para borrar la credencial:', (err as Error).message);
          throw new HttpError(503, 'No pudimos enviarte el código. Intenta de nuevo en unos minutos.');
        }
      }
      res.status(200).json({ ok: true, email: user.email });
      return;
    }
    if (body.step !== 'confirm') throw new HttpError(400, 'Paso desconocido.');
    const code = String(body.code ?? '').replace(/\D/g, '');
    if (code.length !== 6) throw new HttpError(400, 'El código tiene 6 dígitos: revísalo en tu correo.');
    if (String(body.phrase ?? '').trim().toUpperCase() !== DELETE_PHRASE) {
      throw new HttpError(400, `Escribe ${DELETE_PHRASE} para confirmar que quieres borrar tu credencial.`);
    }
    const check = await consumeResetCode(db, user._id, code, 'delete');
    if (!check.ok) throw new HttpError(400, codeError(check));
    await deleteAccount(db, user, { unsubscribe: body.unsubscribe === true });
    await endSession(db, req, res);
    res.status(200).json({ ok: true });
  },

  // Edita el nombre, el apodo y el color del avatar.
  async profile({ req, res, body, db }) {
    const { user } = await requireUser(db, req);
    await limit(db, `profile:${user._id}`, { max: 30, windowMs: 15 * MIN });
    const name = text(body.name, { field: 'nombre', min: 2, max: 60 });
    const nick = nickname(body.nickname);
    const color = (body.avatarColor ?? 'nivel') as AvatarColor;
    if (!AVATAR_COLORS.includes(color)) throw new HttpError(400, 'Ese color no está disponible.');
    const needs = AVATAR_COLOR_LEVEL[color] ?? 1;
    if (progressOf(user).level < needs) throw new HttpError(403, 'Ese color se desbloquea en un nivel más alto.');
    const logro = AVATAR_COLOR_ACHIEVEMENT[color];
    if (logro && !user.achievements?.[logro]) throw new HttpError(403, 'Ese cuadro se desbloquea con un logro secreto.');

    const update: { $set: Partial<UserDoc>; $unset?: { nickname?: ''; avatarColor?: '' } } = { $set: { name, updatedAt: new Date() }, $unset: {} };
    if (nick) update.$set.nickname = nick; else update.$unset!.nickname = '';
    if (color !== 'nivel') update.$set.avatarColor = color; else update.$unset!.avatarColor = '';
    if (!Object.keys(update.$unset!).length) delete update.$unset;
    const saved = await db.collection(COLLECTIONS.users).findOneAndUpdate({ _id: user._id }, update, { returnDocument: 'after' });
    if (!saved) throw new HttpError(401, 'Inicia sesión para continuar.');
    res.status(200).json({ user: toPublicUser(saved) });
  },
};

export default route({
  // GET /api/auth/me: el usuario con sesión, o null.
  async GET(req, res) {
    res.setHeader('Cache-Control', CACHE.none);
    if (queryString(req, 'action') !== 'me') throw new HttpError(404, 'Acción desconocida.');
    const db = await getDb();
    const auth = await currentUser(db, req);
    res.status(200).json({ user: auth ? toPublicUser(auth.user) : null });
  },

  // POST ejecuta la acción de la URL.
  async POST(req, res) {
    res.setHeader('Cache-Control', CACHE.none);
    const name = queryString(req, 'action');
    if (!name || !Object.hasOwn(POST_ACTIONS, name)) throw new HttpError(404, 'Acción desconocida.');
    const action = POST_ACTIONS[name];
    assertSameOrigin(req);
    const body = readJson(req);
    const db = await getDb();
    await action({ req, res, body, db });
  },
});
