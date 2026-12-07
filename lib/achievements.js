export const ACHIEVEMENTS = [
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

export const ACHIEVEMENTS_XP = ACHIEVEMENTS.reduce((sum, a) => sum + a.xp, 0);

export const LEVEL_XP = [0, ACHIEVEMENTS_XP, 2000, 5000];

export const MAX_EXTRA_XP = 1_000_000;

export const LEVEL_PERKS = [
  { productPct: 0, dropPct: 0, freeShippingFrom: null },
  { productPct: 5, dropPct: 0, freeShippingFrom: null },
  { productPct: 5, dropPct: 10, freeShippingFrom: null },
  { productPct: 5, dropPct: 10, freeShippingFrom: 5_000_000 },
];
export const perksFor = (level) => LEVEL_PERKS[Math.min(Math.max(level, 1), LEVEL_PERKS.length) - 1];

export const PURCHASE_XP_CENTS = 100_000;
export const PURCHASE_XP = 5;
export const purchaseXpFor = (cents) => Math.floor(cents / PURCHASE_XP_CENTS) * PURCHASE_XP;

export const ARCADE_GAMES = {
  breakout: { max: 40, per: 4 },
  snake: { max: 400, per: 3 },
  pacman: { max: 251, per: 25 },
};
export const ARCADE_XP_STEP = 5;
export const ARCADE_MAX_XP = 50;
export const arcadeXpFor = (game, score) => Math.min(
  ARCADE_MAX_XP,
  Math.max(1, Math.ceil((score * ARCADE_XP_STEP) / (ARCADE_GAMES[game] ?? ARCADE_GAMES.breakout).per)),
);
export const arcadeDay = (date = new Date()) => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(date);

export const AVATAR_COLORS = ['nivel', 'cian', 'rosa', 'ambar', 'lila', 'verde', 'naranja', 'lima', 'rojo', 'hueso', 'adepto', 'leyenda', 'mitico', 'holo', 'pixel'];
export const AVATAR_COLOR_LEVEL = { adepto: 2, leyenda: 3, mitico: 4, holo: 4 };
export const AVATAR_COLOR_ACHIEVEMENT = { pixel: 'viejo-truco' };

export function avatarColorFor(color, level, achievements = {}) {
  if (!AVATAR_COLORS.includes(color)) return 'nivel';
  const logro = AVATAR_COLOR_ACHIEVEMENT[color];
  if (logro && !achievements?.[logro]) return 'nivel';
  return level >= (AVATAR_COLOR_LEVEL[color] ?? 1) ? color : 'nivel';
}

export function seenAchievements(count, total) {
  const ids = [];
  if (count >= 1) ids.push('primer-vistazo');

  if (total > 0 && count >= total) ids.push('archivo-completo');
  return ids;
}

export function levelFor(xp) {
  let level = 1;
  while (level < LEVEL_XP.length && xp >= LEVEL_XP[level]) level += 1;
  return level;
}

export function progressOf(user) {
  const unlocked = Object.entries(user.achievements ?? {}).filter(([id, at]) => XP_BY_ID.has(id) && at instanceof Date);
  const extra = Number.isInteger(user.extraXp) && user.extraXp > 0 ? Math.min(user.extraXp, MAX_EXTRA_XP) : 0;
  const arcadeXp = Number.isInteger(user.arcadeXp) && user.arcadeXp > 0 ? Math.min(user.arcadeXp, MAX_EXTRA_XP) : 0;
  const purchaseXp = Number.isInteger(user.purchaseXp) && user.purchaseXp > 0 ? Math.min(user.purchaseXp, MAX_EXTRA_XP) : 0;
  const xp = unlocked.reduce((sum, [id]) => sum + XP_BY_ID.get(id), 0) + extra + arcadeXp + purchaseXp;
  return {
    xp,
    arcadeXp,
    purchaseXp,
    level: levelFor(xp),
    achievements: Object.fromEntries(unlocked.map(([id, at]) => [id, at.toISOString()])),
  };
}
