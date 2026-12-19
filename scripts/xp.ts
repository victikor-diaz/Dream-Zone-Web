// XP de una credencial: npm run xp -- correo@ejemplo.com [xp extra] muestra su progreso o fija su XP extra.
import { getDb, closeDb } from '../lib/mongodb.ts';
import { COLLECTIONS } from '../lib/catalog.ts';
import type { UpdateFilter } from 'mongodb';
import type { UserDoc } from '../lib/documents.ts';
import { email as emailField } from '../lib/validate.ts';
import { ACHIEVEMENTS, LEVEL_XP, MAX_EXTRA_XP, progressOf } from '../lib/achievements.ts';

const NAMES = ['Novato', 'Adepto', 'Leyenda', 'Mítico'];
const [raw, amountRaw] = process.argv.slice(2);

// Muestra XP, nivel y logros de la cuenta; con una cantidad fija su XP extra y con 0 lo quita.
async function main() {
  let email: string;
  try {
    email = emailField(raw ?? '');
  } catch {
    console.error('> uso: npm run xp -- correo@ejemplo.com [xp extra]');
    process.exitCode = 1;
    return;
  }
  const amount = amountRaw === undefined ? null : Number(amountRaw);
  if (amount !== null && (!Number.isInteger(amount) || amount < 0 || amount > MAX_EXTRA_XP)) {
    console.error(`> el XP extra debe ser un entero entre 0 y ${MAX_EXTRA_XP.toLocaleString('en-US')}`);
    process.exitCode = 1;
    return;
  }

  const db = await getDb();
  const users = db.collection(COLLECTIONS.users);
  let user = await users.findOne({ email });
  if (!user) {
    console.error(`> no hay ninguna cuenta con ${email}`);
    process.exitCode = 1;
    return;
  }
  if (amount !== null) {
    const update: UpdateFilter<UserDoc> = amount ? { $set: { extraXp: amount } } : { $unset: { extraXp: '' } };
    user = await users.findOneAndUpdate({ _id: user._id }, update, { returnDocument: 'after' });
  }

  const { xp, level, achievements, arcadeXp } = progressOf(user!);
  const next = LEVEL_XP[level];
  console.log(`> ${user!.name} <${email}>`);
  console.log(`  Lv ${String(level).padStart(2, '0')} · ${NAMES[level - 1]} · ${xp.toLocaleString('en-US')} XP${next ? ` (siguiente nivel a ${next.toLocaleString('en-US')} XP)` : ' · nivel máximo'}`);
  console.log(`  logros ${Object.keys(achievements).length}/${ACHIEVEMENTS.length} · XP extra ${(user!.extraXp ?? 0).toLocaleString('en-US')} · arcade ${arcadeXp.toLocaleString('en-US')}`);
}

main()
  .catch((err) => {
    console.error('> falló:', (err as Error).message);
    process.exitCode = 1;
  })
  .finally(closeDb);
