// Curaduría › Equipo: invitar personas, cambiar su rol y quitarles el acceso.
import { readJson, HttpError, queryString } from '../http.ts';
import type { ApiRequest, CodedError } from '../http.ts';
import type { StoreDb, User } from '../documents.ts';
import type { AdminInviteResponse, AdminTeamResponse, Role } from '../types.ts';
import { email as emailField, text, oneOf } from '../validate.ts';
import { COLLECTIONS, toTeamMember } from '../catalog.ts';
import { grantAdmin, renewInvite, cancelInvite, inviteLink } from '../team.ts';
import { sendMail, appUrl, inviteEmail } from '../mailer.ts';
import { limit } from '../rate-limit.ts';
import { idParam } from './common.ts';
import type { AdminModule } from './common.ts';

// Manda el correo de invitación.
async function deliver(req: ApiRequest, user: User, token: string, inviter: User) {
  const url = inviteLink(appUrl(req), token);
  let emailed = false;
  try {
    await sendMail({ to: user.email, ...inviteEmail({ name: user.name, url, inviter: inviter.name }) });
    emailed = true;
  } catch (err) {
    if ((err as CodedError).code !== 'DZ_MAIL_OFF') console.error('[equipo] no se pudo enviar la invitación:', (err as Error).message);
  }
  return { inviteUrl: url, emailed };
}

// Busca la cuenta del id de la URL.
async function findUser(db: StoreDb, req: ApiRequest) {
  const user = await db.collection(COLLECTIONS.users).findOne({ _id: idParam(req, 'cuenta') });
  if (!user) throw new HttpError(404, 'Esa cuenta ya no existe.');
  return user;
}

const SELF = 'No puedes quitarte el acceso a ti mismo: pídeselo a otra persona de la curaduría.';

const team: AdminModule = {
  // Lista el equipo, con las invitaciones pendientes, y cuántos clientes hay.
  async GET({ res, db, auth }) {
    const users = db.collection(COLLECTIONS.users);
    const [members, customers] = await Promise.all([
      users.find({ role: 'admin' }).sort({ createdAt: 1 }).limit(200).toArray(),
      users.countDocuments({ role: { $ne: 'admin' } }),
    ]);
    res.status(200).json({ members: members.map(toTeamMember), me: auth.user._id.toHexString(), customers } satisfies AdminTeamResponse);
  },

  // Invita a alguien por correo.
  async POST({ req, res, db, auth }) {
    await limit(db, `invite:${auth.user._id}`, {
      max: 30, windowMs: 60 * 60 * 1000, message: 'Demasiadas invitaciones seguidas. Espera un poco y vuelve a intentar.',
    });
    if (queryString(req, 'action') === 'link') {
      const user = await findUser(db, req);
      const token = await renewInvite(db, user);
      return res.status(200).json({ member: toTeamMember(user), ...(await deliver(req, user, token, auth.user)) } satisfies AdminInviteResponse);
    }

    const body = readJson(req);
    const address = emailField(body.email);
    const name = typeof body.name === 'string' && body.name.trim() ? text(body.name, { field: 'nombre', min: 2, max: 60 }) : null;
    const { user, created, token } = await grantAdmin(db, { email: address, name, invitedBy: auth.user });
    const delivery = token ? await deliver(req, user, token, auth.user) : { inviteUrl: null, emailed: false };
    res.status(created ? 201 : 200).json({ member: toTeamMember(user), created, ...delivery } satisfies AdminInviteResponse);
  },

  // Cambia el rol de una cuenta; nadie puede quitarse el acceso a sí mismo.
  async PUT({ req, res, db, auth }) {
    const user = await findUser(db, req);
    const role = oneOf<Role>(readJson(req).role, ['admin', 'customer'], 'rol');
    if (role === 'customer' && user._id.equals(auth.user._id)) throw new HttpError(400, SELF);
    if (role === 'customer' && !user.passwordHash) {
      throw new HttpError(400, 'Esta invitación aún no se activa: cancélala en lugar de quitarle el acceso.');
    }
    const updated = await db.collection(COLLECTIONS.users).findOneAndUpdate(
      { _id: user._id },
      { $set: { role, updatedAt: new Date() } },
      { returnDocument: 'after' },
    );
    res.status(200).json({ member: toTeamMember(updated!) });
  },

  // Cancela una invitación o quita a alguien del equipo.
  async DELETE({ req, res, db, auth }) {
    const user = await findUser(db, req);
    if (user._id.equals(auth.user._id)) throw new HttpError(400, SELF);
    await cancelInvite(db, user);
    res.status(200).json({ ok: true });
  },
};
export default team;
