// Credenciales sin uso en 2 años: npm run cuentas:inactivas las lista, -- avisar manda el aviso y -- borrar elimina las que no volvieron.
import { getDb, closeDb } from '../lib/mongodb.ts';
import { COLLECTIONS } from '../lib/catalog.ts';
import type { Filter } from 'mongodb';
import type { UserDoc } from '../lib/documents.ts';
import { deleteAccount } from '../lib/auth.ts';
import { mailEnabled, sendMail, appUrl, inactiveNoticeEmail } from '../lib/mailer.ts';
import { INACTIVE_NOTICE_DAYS, inactiveSince } from '../lib/privacy.ts';

const DAY = 24 * 60 * 60 * 1000;
const step = process.argv[2] ?? '';

// Lista, avisa o borra las cuentas de clientes sin uso en 2 años, según el paso pedido.
async function main() {
  if (!['', 'avisar', 'borrar'].includes(step)) {
    console.error('> uso: npm run cuentas:inactivas [-- avisar | borrar]');
    process.exitCode = 1;
    return;
  }
  const db = await getDb();
  const users = db.collection(COLLECTIONS.users);
  const now = new Date();
  const since = inactiveSince(now);
  const idle: Filter<UserDoc> = { role: 'customer', $or: [{ lastLoginAt: { $lt: since } }, { lastLoginAt: null, createdAt: { $lt: since } }] };
  const noticed = { $expr: { $gt: ['$inactiveNoticeAt', { $ifNull: ['$lastLoginAt', '$createdAt'] }] } };
  const toWarn = { ...idle, $nor: [noticed] };
  const due = new Date(now.getTime() - INACTIVE_NOTICE_DAYS * DAY);
  const toDelete = { ...idle, ...noticed, inactiveNoticeAt: { $lte: due } };

  if (step === 'avisar') {
    if (!mailEnabled()) {
      console.error('> falta configurar el correo (SMTP_*): sin aviso no se puede borrar ninguna credencial');
      process.exitCode = 1;
      return;
    }
    const deadline = new Date(now.getTime() + INACTIVE_NOTICE_DAYS * DAY);
    let sent = 0;
    for (const user of await users.find(toWarn).toArray()) {
      try {
        await sendMail({ to: user.email, ...inactiveNoticeEmail({ name: user.name, url: `${appUrl()}/cuenta#entrar`, deadline }) });
        await users.updateOne({ _id: user._id }, { $set: { inactiveNoticeAt: now } });
        sent += 1;
      } catch (err) {
        console.error(`> no se pudo avisar a ${user.email}: ${(err as Error).message}`);
      }
    }
    console.log(`> avisos enviados: ${sent}`);
    return;
  }

  if (step === 'borrar') {
    let gone = 0;
    for (const user of await users.find(toDelete).toArray()) {
      await deleteAccount(db, user);
      gone += 1;
    }
    console.log(`> credenciales borradas: ${gone}`);
    return;
  }

  const [warn, waiting, ready] = await Promise.all([
    users.countDocuments(toWarn),
    users.countDocuments({ ...idle, ...noticed, inactiveNoticeAt: { $gt: due } }),
    users.countDocuments(toDelete),
  ]);
  console.log(`> sin entrar desde ${since.toISOString().slice(0, 10)}: ${warn} por avisar · ${waiting} avisadas (esperando ${INACTIVE_NOTICE_DAYS} días) · ${ready} por borrar`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());