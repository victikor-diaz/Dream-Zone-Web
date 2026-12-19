// Logros, niveles, XP del arcade y de las compras, y colores del avatar.
import type { Achievement, ArcadeGame, AvatarColor, LevelPerks, Progress } from './types.ts';
import type { UserDoc } from './documents.ts';

// Lista de logros: rareza de 1 a 5, XP y pista para los secretos.
export const ACHIEVEMENTS: Achievement[] = [
  { id: 'credencial', name: 'Credencial en mano', desc: 'Crea tu credencial de jugador.', xp: 20, rarity: 1 },
  { id: 'primer-vistazo', name: 'Primer vistazo', desc: 'Registra tu primera pieza en el visor.', xp: 20, rarity: 1 },
  { id: 'primera-moneda', name: 'Primera moneda', desc: 'Juega tu primera partida en el arcade.', xp: 40, rarity: 2 },
  { id: 'archivo-completo', name: 'Archivo completo', desc: 'Registra todas las piezas del índice.', xp: 80, rarity: 4 },
  { id: 'primer-botin', name: 'Primer botín', desc: 'Añade una pieza a tu carrito.', xp: 40, rarity: 2 },
  { id: 'sin-raton', name: 'Sin ratón', desc: 'Recorre el índice solo con el teclado.', xp: 30, rarity: 2 },
  { id: 'hola-terminal', name: 'Hola, terminal', desc: 'Ejecuta un comando en la terminal.', xp: 30, rarity: 2 },
  { id: 'cazador', name: 'Cazador de reliquias', desc: 'Envía una ficha de encargo.', xp: 60, rarity: 3 },
  { id: 'en-la-lista', name: 'En la lista', desc: 'Suscríbete y recibe cada drop al instante.', xp: 30, rarity: 2 },
  { id: 'cartografo', name: 'Cartógrafo', desc: 'Traza la ruta hasta la sala física.', xp: 30, rarity: 2 },
  { id: 'buho', name: 'Búho nocturno', desc: 'Visita el archivo entre las 00:00 y las 05:00.', xp: 50, rarity: 4, secret: true, hint: 'Vuelve cuando la ciudad duerma.' },
  { id: 'viejo-truco', name: 'Viejo truco', desc: '↑ ↑ ↓ ↓ ← → ← → B A', xp: 70, rarity: 5, secret: true, hint: 'Arriba, arriba… el truco de siempre también funciona aquí.' },
];

export const ACHIEVEMENT_IDS = new Set(ACHIEVEMENTS.map((a) => a.id));
const XP_BY_ID = new Map(ACHIEVEMENTS.map((a) => [a.id, a.xp]));

// XP de todos los logros juntos (500): justo lo que pide Adepto.
export const ACHIEVEMENTS_XP = ACHIEVEMENTS.reduce((sum, a) => sum + a.xp, 0);

// XP mínimo de cada nivel: Novato, Adepto, Leyenda y Mítico.
export const LEVEL_XP = [0, ACHIEVEMENTS_XP, 2000, 5000];

// Tope del XP extra: regalos de la curaduría, arcade y compras.
export const MAX_EXTRA_XP = 1_000_000;

// Descuentos de cada nivel al pagar; los mismos números que en src/progress.ts.
export const LEVEL_PERKS: LevelPerks[] = [
  { productPct: 0, dropPct: 0, freeShippingFrom: null },
  { productPct: 5, dropPct: 0, freeShippingFrom: null },
  { productPct: 5, dropPct: 10, freeShippingFrom: null },
  { productPct: 5, dropPct: 10, freeShippingFrom: 5_000_000 },
];
// Beneficios de un nivel.
export const perksFor = (level: number) => LEVEL_PERKS[Math.min(Math.max(level, 1), LEVEL_PERKS.length) - 1];

// Compras: 5 XP por cada $1.000 pagados en piezas y drops; el envío no cuenta.
export const PURCHASE_XP_CENTS = 100_000;
export const PURCHASE_XP = 5;
export const purchaseXpFor = (cents: number) => Math.floor(cents / PURCHASE_XP_CENTS) * PURCHASE_XP;

// Arcade: los tres juegos, su puntaje máximo y cuántos puntos valen 5 XP.
export const ARCADE_GAMES: Record<ArcadeGame, { max: number; per: number }> = {
  breakout: { max: 40, per: 4 },
  snake: { max: 400, per: 3 },
  pacman: { max: 251, per: 25 },
};
export const ARCADE_XP_STEP = 5;
export const ARCADE_MAX_XP = 50;
// XP de una partida según el puntaje, de 1 a 50.
export const arcadeXpFor = (game: ArcadeGame, score: number) => Math.min(
  ARCADE_MAX_XP,
  Math.max(1, Math.ceil((score * ARCADE_XP_STEP) / (ARCADE_GAMES[game] ?? ARCADE_GAMES.breakout).per)),
);
// Hoy en Bogotá (AAAA-MM-DD): la moneda del arcade se renueva a medianoche.
export const arcadeDay = (date = new Date()) => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(date);

// Colores del avatar; algunos se desbloquean con un nivel o un logro.
export const AVATAR_COLORS: AvatarColor[] = ['nivel', 'cian', 'rosa', 'ambar', 'lila', 'verde', 'naranja', 'lima', 'rojo', 'hueso', 'adepto', 'leyenda', 'mitico', 'holo', 'pixel'];
export const AVATAR_COLOR_LEVEL: Partial<Record<AvatarColor, number>> = { adepto: 2, leyenda: 3, mitico: 4, holo: 4 };
export const AVATAR_COLOR_ACHIEVEMENT: Partial<Record<AvatarColor, string>> = { pixel: 'viejo-truco' };

// El color guardado si ya está desbloqueado; si no, el del nivel.
export function avatarColorFor(color: AvatarColor | undefined, level: number, achievements: UserDoc['achievements'] = {}): AvatarColor {
  if (!color || !AVATAR_COLORS.includes(color)) return 'nivel';
  const logro = AVATAR_COLOR_ACHIEVEMENT[color];
  if (logro && !achievements?.[logro]) return 'nivel';
  return level >= (AVATAR_COLOR_LEVEL[color] ?? 1) ? color : 'nivel';
}

// Logros del registro de vistas: cuántas piezas del índice ha visto la credencial.
export function seenAchievements(count: number, total: number) {
  const ids: string[] = [];
  if (count >= 1) ids.push('primer-vistazo');

  if (total > 0 && count >= total) ids.push('archivo-completo');
  return ids;
}

// Nivel que corresponde a un XP.
export function levelFor(xp: number) {
  let level = 1;
  while (level < LEVEL_XP.length && xp >= LEVEL_XP[level]) level += 1;
  return level;
}

// XP, nivel y logros de una cuenta tal como los ve el navegador.
export function progressOf(user: Pick<UserDoc, 'achievements' | 'extraXp' | 'arcadeXp' | 'purchaseXp'>): Progress {
  const unlocked = Object.entries(user.achievements ?? {}).filter(([id, at]) => XP_BY_ID.has(id) && at instanceof Date);
  const extra = Number.isInteger(user.extraXp) && user.extraXp! > 0 ? Math.min(user.extraXp!, MAX_EXTRA_XP) : 0;
  const arcadeXp = Number.isInteger(user.arcadeXp) && user.arcadeXp! > 0 ? Math.min(user.arcadeXp!, MAX_EXTRA_XP) : 0;
  const purchaseXp = Number.isInteger(user.purchaseXp) && user.purchaseXp! > 0 ? Math.min(user.purchaseXp!, MAX_EXTRA_XP) : 0;
  const xp = unlocked.reduce((sum, [id]) => sum + XP_BY_ID.get(id)!, 0) + extra + arcadeXp + purchaseXp;
  return {
    xp,
    arcadeXp,
    purchaseXp,
    level: levelFor(xp),
    achievements: Object.fromEntries(unlocked.map(([id, at]) => [id, at.toISOString()])),
  };
}
