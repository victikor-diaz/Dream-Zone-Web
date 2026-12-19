// Acceso a la curaduría: dar permisos, renovar y cancelar invitaciones.
import { HttpError } from './http.ts';
import type { CodedError } from './http.ts';
import type { StoreDb, User, UserDoc } from './documents.ts';
import { COLLECTIONS } from './catalog.ts';
import { createResetToken, INVITE_MS } from './auth.ts';

// Enlace de activación que llega en el correo de invitación.
export const inviteLink = (base: string, token: string) => `${base}/cuenta?token=${token}#activar`;

// Da acceso de curaduría a un correo: asciende la cuenta si existe o crea una pendiente.
export async function grantAdmin(db: StoreDb, { email, name = null, invitedBy = null }: { email: string; name?: string | null; invitedBy?: User | null }) {
  const users = db.collection(COLLECTIONS.users);
  const now = new Date();
  const by = invitedBy ? { invitedBy: invitedBy._id, invitedByName: invitedBy.name } : {};
  let user: User | null = await users.findOne({ email });
  let created = false;

  if (!user) {
    user = {
      email,
      name: name ?? email.split('@')[0].slice(0, 60),
      role: 'admin',
      createdAt: now,
      updatedAt: now,
      invitedAt: now,
      ...by,
    } as User;
    try {
      await users.insertOne(user);
      created = true;
    } catch (err) {
      if ((err as CodedError)?.code !== 11000) throw err;
      user = await users.findOne({ email });
    }
  }

  if (!created) {
    if (user!.role === 'admin' && user!.passwordHash) throw new HttpError(409, `${email} ya es parte de la curaduría.`);
    const set: Partial<UserDoc> = { role: 'admin', updatedAt: now, ...by };
    if (!user!.passwordHash) {
      set.invitedAt = now;
      if (name) set.name = name;
    }
    user = await users.findOneAndUpdate({ _id: user!._id }, { $set: set }, { returnDocument: 'after' });
  }

  const token = user!.passwordHash ? null : await createResetToken(db, user!._id, { ttlMs: INVITE_MS });
  return { user: user!, created, token };
}

// Nuevo enlace de activación para una invitación pendiente.
export async function renewInvite(db: StoreDb, user: User) {
  if (user.passwordHash) throw new HttpError(409, 'Esta credencial ya está activa: puede entrar con su contraseña.');
  return createResetToken(db, user._id, { ttlMs: INVITE_MS });
}

// Borra una invitación que nunca se activó.
export async function cancelInvite(db: StoreDb, user: User) {
  if (user.passwordHash) throw new HttpError(409, 'Esta credencial ya está activa: quítale el acceso en lugar de borrarla.');
  await db.collection(COLLECTIONS.users).deleteOne({ _id: user._id, passwordHash: { $exists: false } });
  await db.collection(COLLECTIONS.passwordResets).deleteMany({ userId: user._id });
  await db.collection(COLLECTIONS.sessions).deleteMany({ userId: user._id });
}