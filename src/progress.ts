// Logros, registro de vistas y niveles de la credencial; lo usan la tienda y la página de cuenta.
import type {
  Achievement, AvatarColor, LevelPerks, LineInclude, ProgressResponse, PublicUser, SiteContent,
} from '../lib/types.ts';

// Color del avatar y lo que pide para poder usarlo.
export interface ColorOption {
  id: AvatarColor;
  label: string;
  hex?: string;
  level?: number;
  logro?: string;
}
// Progreso visible, con lo que falta para el siguiente nivel.
export interface ProgressStats {
  signedIn: boolean;
  count: number;
  total: number;
  achXp: number;
  achTotal: number;
  xp: number;
  level: number;
  floor: number;
  next: number | null;
  ratio: number;
}
export interface AvatarLook {
  name?: string;
  color?: AvatarColor;
  level?: number;
  ratio?: number | null;
  preview?: boolean;
}
// Último pago abierto desde este navegador.
export interface LastPayment {
  ref: string;
  path: string;
  at: number;
}
interface Toast {
  html: string;
  kind: 'ach' | 'xp' | 'level';
  lv?: number;
}
type ProgressListener = (info: { fresh?: string }) => void;
// Logros desbloqueados, con su fecha si se sabe.
type Unlocked = Map<string, string | null>;

const DZProgress = (() => {
  'use strict';

  const ACHIEVEMENTS: Achievement[] = [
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
  const BY_ID = new Map(ACHIEVEMENTS.map((a) => [a.id, a]));
  // Entre todos los logros suman justo el XP de Adepto.
  const ACHIEVEMENTS_XP = ACHIEVEMENTS.reduce((sum, a) => sum + a.xp, 0);
  const LEVEL_XP = [0, ACHIEVEMENTS_XP, 2000, 5000];
  // Nombres y beneficios de cada nivel; la curaduría los puede cambiar.
  const LEVELS = [
    { name: 'Novato', perk: 'Tu credencial y acceso a la comunidad.' },
    { name: 'Adepto', perk: '5% en todos los productos.' },
    { name: 'Leyenda', perk: 'Lo de Adepto y 10% en todos los drops.' },
    { name: '*Mítico*', perk: 'Lo de Leyenda y envío gratis desde $50.000.' },
  ];
  // Descuentos de cada nivel al pagar; los mismos números que en lib/achievements.ts.
  const LEVEL_PERKS: LevelPerks[] = [
    { productPct: 0, dropPct: 0, freeShippingFrom: null },
    { productPct: 5, dropPct: 0, freeShippingFrom: null },
    { productPct: 5, dropPct: 10, freeShippingFrom: null },
    { productPct: 5, dropPct: 10, freeShippingFrom: 5_000_000 },
  ];
  const perksFor = (level: number) => LEVEL_PERKS[Math.min(Math.max(level, 1), LEVEL_PERKS.length) - 1];
  const KEY = 'dz.achievements';
  const SEEN_KEY = 'dz.seen';
  const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  const INDEX_SIZE = 48;

  // Colores del avatar y desde qué nivel o logro se pueden usar.
  const AVATAR_COLORS: ColorOption[] = [
    { id: 'nivel', label: 'Tu nivel' },
    { id: 'cian', label: 'Cian', hex: '#3DB8F5' },
    { id: 'rosa', label: 'Rosa', hex: '#FF5C9D' },
    { id: 'ambar', label: 'Ámbar', hex: '#FFB238' },
    { id: 'lila', label: 'Lila', hex: '#A78BFA' },
    { id: 'verde', label: 'Verde', hex: '#4ADE80' },
    { id: 'naranja', label: 'Naranja', hex: '#FF7849' },
    { id: 'lima', label: 'Lima', hex: '#E4FF5E' },
    { id: 'rojo', label: 'Rojo', hex: '#FF6B6B' },
    { id: 'hueso', label: 'Hueso', hex: '#EDEDEB' },
    { id: 'adepto', label: 'Adepto', level: 2 },
    { id: 'leyenda', label: 'Leyenda', level: 3 },
    { id: 'mitico', label: 'Mítico', level: 4 },
    { id: 'holo', label: 'Holo', level: 4 },
    { id: 'pixel', label: 'DZ pixelado', logro: 'viejo-truco' },
  ];
  const COLOR_BY_ID = new Map<AvatarColor, ColorOption>(AVATAR_COLORS.map((c) => [c.id, c]));
  // Estilo especial de cada nivel.
  const LEVEL_SPECIAL: (AvatarColor | null)[] = [null, null, 'adepto', 'leyenda', 'mitico'];
  const SPECIAL_CLASS = { adepto: 'is-adepto', leyenda: 'is-leyenda', mitico: 'is-flow', holo: 'is-holo', pixel: 'is-pixel' };
  const levelSpecial = (level: number) => LEVEL_SPECIAL[Math.min(Math.max(level, 1), 4)] ?? null;

  // Trofeo en pixel art de 16 × 16.
  const TROPHY = '<svg class="trophy-px" viewBox="0 0 16 16" aria-hidden="true" shape-rendering="crispEdges">'
    + '<path d="M4 2h8v6H4zM5 8h6v1H5zM6 9h4v1H6zM7 10h2v2H7zM5 12h6v1H5zM4 13h8v1H4zM1 3h3v1H1zM1 4h1v2H1zM2 6h2v1H2zM12 3h3v1h-3zM14 4h1v2h-1zM12 6h2v1h-2z"/>'
    + '<path class="trophy-px__shine" d="M6 3h1v3H6z"/></svg>';

  // Moneda del arcade en pixel art de 16 × 16.
  const COIN = '<svg class="coin-px" viewBox="0 0 16 16" aria-hidden="true" shape-rendering="crispEdges">'
    + '<path d="M5 1h6v1h2v1h1v2h1v6h-1v2h-1v1h-2v1H5v-1H3v-1H2v-2H1V5h1V3h1V2h2z"/>'
    + '<path class="coin-px__mark" d="M7 4h2v8H7z"/><path class="coin-px__shine" d="M4 5h1v4H4z"/></svg>';

  // Escapa texto para meterlo en HTML.
  const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (c) => (
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>)[c]
  ));
  const pad = (n: number) => String(n).padStart(2, '0');
  const num = (n: number) => Number(n).toLocaleString('en-US');
  const plain = (s: string) => String(s).replace(/\*/g, '');

  let preview = false;
  let user: PublicUser | null = null;
  // Logros desbloqueados: los de la cuenta con sesión, o los de este navegador sin ella.
  let unlocked: Unlocked = readLocal();
  let seen = readSeenLocal();
  let index: string[] | null = null;
  let known = false;
  let markReady!: (value?: unknown) => void;
  const ready = new Promise((resolve) => { markReady = resolve; });
  let saving: Promise<boolean | void> = Promise.resolve();
  const listeners = new Set<ProgressListener>();

  // Avisa a quien escuche que cambió el progreso.
  function emit(info: { fresh?: string } = {}) {
    listeners.forEach((fn) => {
      try {
        fn(info);
      } catch (err) {
        console.error(err);
      }
    });
  }

  // Logros y vistas sin sesión: se guardan en este navegador.
  function readLocal(): Unlocked {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}');
      const entries: [string, string | null][] = Array.isArray(raw) ? raw.map((id) => [id, null]) : Object.entries(raw ?? {});
      return new Map(entries.map(([id, at]): [string, string | null] => [id === 'curador' ? 'primera-moneda' : id, at]).filter(([id]) => BY_ID.has(id)));
    } catch {
      return new Map();
    }
  }
  function writeLocal(map: Unlocked) {
    if (preview) return;
    try {
      if (map.size) localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(map)));
      else localStorage.removeItem(KEY);
    } catch {
    }
  }

  function readSeenLocal(): Set<string> {
    try {
      const raw = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]');
      return new Set(Array.isArray(raw) ? raw.filter((id) => typeof id === 'string' && SLUG_RE.test(id)) : []);
    } catch {
      return new Set();
    }
  }
  function writeSeenLocal(set: Set<string>) {
    if (preview) return;
    try {
      if (set.size) localStorage.setItem(SEEN_KEY, JSON.stringify([...set]));
      else localStorage.removeItem(SEEN_KEY);
    } catch {
    }
  }

  // Logros del registro de vistas, igual que en lib/achievements.ts.
  function seenRules(count: number, total: number) {
    const ids: string[] = [];
    if (count >= 1) ids.push('primer-vistazo');

    if (total > 0 && count >= total) ids.push('archivo-completo');
    return ids;
  }

  // Nivel que corresponde a un XP.
  function levelFor(xp: number) {
    let level = 1;
    while (level < LEVEL_XP.length && xp >= LEVEL_XP[level]) level += 1;
    return level;
  }

  // Progreso visible: con sesión, el de la cuenta; sin sesión, el de este navegador.
  function stats(): ProgressStats {
    const achXp = [...unlocked.keys()].reduce((sum, id) => sum + BY_ID.get(id)!.xp, 0);
    const xp = Number.isInteger(user?.xp) ? user!.xp : achXp;
    const level = Number.isInteger(user?.level) ? user!.level : levelFor(xp);
    const floor = LEVEL_XP[level - 1];
    const next = LEVEL_XP[level] ?? null;
    return {
      signedIn: Boolean(user),
      count: unlocked.size,
      total: ACHIEVEMENTS.length,
      achXp,
      achTotal: ACHIEVEMENTS_XP,
      xp,
      level,
      floor,
      next,
      ratio: next ? Math.min(1, Math.max(0, (xp - floor) / (next - floor))) : 1,
    };
  }

  const levelName = (n: number) => plain(LEVELS[n - 1].name);

  // Cómo se presenta una cuenta: su apodo o, si no tiene, su nombre.
  const displayName = (u?: { nickname?: string | null; name?: string } | null) => (u?.nickname || u?.name || '').trim();

  // Pinta el avatar: color, nivel, inicial y barrita de XP.
  function paintAvatar(el: HTMLElement, { name = '', color = 'nivel', level = 1, ratio = null, preview = false }: AvatarLook = {}) {
    let c = COLOR_BY_ID.get(color) ?? COLOR_BY_ID.get('nivel')!;
    if (!preview && level < (c.level ?? 1)) c = COLOR_BY_ID.get('nivel')!;
    const look = c.id === 'nivel' ? levelSpecial(level) : c.id;
    el.dataset.lv = String(level);
    if (c.hex) el.style.setProperty('--fill', c.hex);
    else el.style.removeProperty('--fill');
    Object.entries(SPECIAL_CLASS).forEach(([id, cls]) => el.classList.toggle(cls, look === id));
    if (ratio !== null) el.style.setProperty('--p', ratio.toFixed(3));
    const initial = (Array.from(String(name).trim())[0] ?? '?').toUpperCase();
    const face = look === 'pixel' ? 'DZ' : initial;
    if (el.textContent !== face) {
      if (look === 'pixel') el.innerHTML = '<span class="avatar__dz">DZ</span>';
      else el.textContent = initial;
    }
  }

  // Qué desbloquea un color del avatar, o null si ya se puede usar.
  function colorLock(c: ColorOption, level = stats().level) {
    if (c.logro && !unlocked.has(c.logro)) return 'logro secreto';
    if (level < (c.level ?? 1)) return `solo ${levelName(c.level!)}`;
    return null;
  }

  // Una frase con lo que falta para el siguiente nivel.
  function nextStep(s = stats()) {
    if (!s.next) return `Nivel máximo: eres ${levelName(s.level)}.`;
    if (s.level === 1) {
      const missing = s.total - s.count;
      return `Te ${missing === 1 ? 'falta 1 logro' : `faltan ${missing} logros`} para ${levelName(2)}.`;
    }
    return `${levelName(s.level + 1)} pide ${num(s.next)} XP (te faltan ${num(s.next - s.xp)}): suman la moneda diaria del arcade (hasta 50 XP por partida) y tus compras (5 XP por cada $1.000).`;
  }

  // Envía datos a la API de la cuenta.
  async function post<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'same-origin',
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error || `Error ${res.status}`);
    return data;
  }

  // Toma la credencial que devolvió el servidor sin perder vistas que van en camino.
  function adopt(next: PublicUser) {
    user = next;
    unlocked = new Map(Object.entries(next.achievements ?? {}));
    seen = new Set([...(next.seen ?? []), ...seen]);
  }

  // Manda logros a la cuenta de a uno; si falla, quedan en el navegador y se reintentan en la próxima visita.
  function claim(ids: string[]) {
    saving = saving.then(async () => {
      const owner = user;
      if (!owner) return false;
      const before = stats().level;
      try {
        const data = await post<ProgressResponse>('/api/auth/achievements', { ids });
        if (user !== owner) return true;
        adopt(data.user);
        emit();
        if (user!.level > before) toastLevel(user!.level);
        return true;
      } catch {
        const local = readLocal();
        ids.forEach((id) => { if (!local.has(id)) local.set(id, unlocked.get(id) ?? null); });
        writeLocal(local);
        return false;
      }
    });
    return saving;
  }

  // Suma piezas al registro de vistas de la credencial, de a 48.
  function sendSeen(ids: string[]) {
    const batches: string[][] = [];
    for (let i = 0; i < ids.length; i += INDEX_SIZE) batches.push(ids.slice(i, i + INDEX_SIZE));
    if (!batches.length) batches.push([]);
    batches.forEach((batch) => {
      saving = saving.then(async () => {
        const owner = user;
        if (!owner) return false;
        const before = stats().level;
        try {
          const data = await post<ProgressResponse>('/api/auth/seen', { ids: batch });
          if (user !== owner) return true;
          adopt(data.user);
          data.unlocked.forEach((id) => toastAchievement(id));
          emit({ fresh: data.unlocked[0] });
          if (user!.level > before) toastLevel(user!.level);
          return true;
        } catch {
          const local = readSeenLocal();
          batch.forEach((id) => local.add(id));
          writeSeenLocal(local);
          return false;
        }
      });
    });
    return saving;
  }

  // Revisa los logros de vistas con lo registrado y el índice actual.
  function checkSeen() {
    if (!index || !known || preview) return;
    const count = index.filter((id) => seen.has(id)).length;
    const earned = seenRules(count, index.length).filter((id) => !unlocked.has(id));
    if (!earned.length) return;
    if (user) sendSeen([]);
    else earned.forEach((id) => unlock(id));
  }

  // Recibe la credencial con sesión y le pasa lo ganado o visto sin sesión en este navegador.
  async function setUser(next?: PublicUser | null) {
    user = next ?? null;
    known = true;
    const local = readLocal();
    const localSeen = readSeenLocal();
    unlocked = user ? new Map(Object.entries(user.achievements ?? {})) : local;
    seen = user ? new Set([...(user.seen ?? []), ...localSeen]) : localSeen;
    markReady();
    emit();
    if (preview) return;
    if (!user) {
      checkSeen();
      return;
    }

    const pending = [...local.keys()].filter((id) => !unlocked.has(id));
    const fresh = unlocked.has('credencial') ? [] : ['credencial'];
    if (pending.length || fresh.length) {
      pending.forEach((id) => unlocked.set(id, local.get(id)!));
      fresh.forEach((id) => {
        unlocked.set(id, new Date().toISOString());
        toastAchievement(id);
      });
      emit();
      if (await claim([...pending, ...fresh])) writeLocal(new Map());
    } else if (local.size) {
      writeLocal(new Map());
    }
    if (!user) return;

    const accountSeen = new Set(user.seen ?? []);
    const pendingSeen = [...localSeen].filter((id) => !accountSeen.has(id));
    if (pendingSeen.length) {
      if (await sendSeen(pendingSeen)) writeSeenLocal(new Set());
    } else {
      if (localSeen.size) writeSeenLocal(new Set());
      checkSeen();
    }
  }

  // Registra una pieza como vista; devuelve false si ya lo estaba.
  function markSeen(id: string) {
    if (preview || !SLUG_RE.test(id) || seen.has(id)) return false;
    seen.add(id);
    emit();
    if (user) {
      sendSeen([id]);
    } else {
      writeSeenLocal(seen);
      checkSeen();
    }
    return true;
  }

  // Piezas del índice con las que se cuentan los logros de vistas.
  function setIndex(ids: Iterable<string>) {
    index = [...ids];
    checkSeen();
  }

  // Desbloquea un logro si aún no lo tiene y lo anuncia.
  async function unlock(id: string) {
    if (preview || !BY_ID.has(id)) return false;
    await ready;
    if (unlocked.has(id)) return false;
    unlocked.set(id, new Date().toISOString());
    toastAchievement(id);
    emit({ fresh: id });
    if (user) await claim([id]);
    else writeLocal(unlocked);
    return true;
  }

  // Miniaturas de las líneas del carrito y del pedido.
  const MOSAIC_CELLS = 4;
  const EMPTY_CELL = '<span class="lthumb__cell"></span>';
  const photoOf = (item: { name: string; image?: string | null }) => (item.image
    ? `<img src="${esc(item.image)}" alt="" loading="lazy" decoding="async">`
    : `<span class="lthumb__none">${esc(Array.from(item.name ?? '·')[0])}</span>`);

  // Foto de la pieza; un drop muestra sus piezas en un mosaico de 2 × 2.
  function lineThumb(line: { name: string; image?: string | null; includes?: LineInclude[] }) {
    const pieces = line.includes ?? [];
    if (!pieces.length) return `<span class="lthumb" aria-hidden="true">${photoOf(line)}</span>`;
    const more = pieces.length > MOSAIC_CELLS ? pieces.length - MOSAIC_CELLS + 1 : 0;
    const cells = (more ? pieces.slice(0, MOSAIC_CELLS - 1) : pieces).map((p) => `<span class="lthumb__cell">${photoOf(p)}</span>`);
    if (more) cells.push(`<span class="lthumb__cell lthumb__more">+${more}</span>`);
    if (cells.length === 2) cells.splice(1, 0, EMPTY_CELL, EMPTY_CELL);
    while (cells.length < MOSAIC_CELLS) cells.push(EMPTY_CELL);
    return `<span class="lthumb lthumb--mosaic" aria-hidden="true">${cells.join('')}</span>`;
  }

  // Último pago abierto desde este navegador, para volver a su recibo si se cerró Wompi sin regresar.
  const LAST_PAYMENT = 'dz.pago.ultimo';
  const LAST_PAYMENT_RE = /^\/pago(?:\.html)?\?ref=DZ\d{6}-[A-Z2-9]{6}&k=[\w-]+$/;
  const LAST_PAYMENT_MS = 24 * 60 * 60 * 1000;

  function forgetPayment(reference?: string) {
    try {
      const last: LastPayment | null = JSON.parse(localStorage.getItem(LAST_PAYMENT) ?? 'null');
      if (!reference || last?.ref === reference) localStorage.removeItem(LAST_PAYMENT);
    } catch {
    }
  }
  function rememberPayment(ref: string, path: string) {
    try {
      localStorage.setItem(LAST_PAYMENT, JSON.stringify({ ref, path, at: Date.now() }));
    } catch {
    }
  }
  // El último pedido abierto en Wompi, o null si no hay o ya pasó un día.
  function lastPayment() {
    let last: LastPayment | null = null;
    try {
      last = JSON.parse(localStorage.getItem(LAST_PAYMENT) ?? 'null');
    } catch {
      return null;
    }
    if (!last) return null;
    if (LAST_PAYMENT_RE.test(last.path ?? '') && Date.now() - last.at < LAST_PAYMENT_MS) return last;
    forgetPayment();
    return null;
  }

  // Olvida los logros y vistas guardados en este navegador.
  function clearLocal() {
    writeLocal(new Map());
    writeSeenLocal(new Set());
    if (!user) {
      unlocked = new Map();
      seen = new Set();
      emit();
    }
  }

  // Aplica los textos de la curaduría a logros y niveles.
  function applyCopy(site?: SiteContent | null) {
    Object.entries(site?.logros?.items ?? {}).forEach(([id, item]) => {
      const a = BY_ID.get(id);
      if (!a || !item) return;
      if (typeof item.name === 'string' && item.name) a.name = item.name;
      if (typeof item.desc === 'string' && item.desc) a.desc = item.desc;
      if (a.secret && typeof item.hint === 'string' && item.hint) a.hint = item.hint;
    });
    const levels = site?.niveles?.levels;
    if (Array.isArray(levels)) {
      levels.slice(0, LEVELS.length).forEach((l, i) => {
        if (typeof l?.name === 'string' && l.name) LEVELS[i].name = l.name;
        if (typeof l?.perk === 'string') LEVELS[i].perk = l.perk;
      });
    }
    emit();
  }

  // Notificaciones de logros y XP: hasta 3 a la vez y las demás en cola.
  const MAX_VISIBLE = 3;
  const queue: Toast[] = [];
  let visible = 0;
  const stack = document.createElement('div');
  stack.className = 'toasts';
  stack.setAttribute('role', 'status');
  stack.setAttribute('aria-live', 'polite');
  document.body.append(stack);

  function pump() {
    while (visible < MAX_VISIBLE && queue.length) showToast(queue.shift()!);
  }
  // Muestra una notificación y la quita después de unos segundos.
  function showToast({ html, kind, lv }: Toast) {
    const el = document.createElement('div');
    el.className = `toast toast--${kind}`;
    if (lv) el.dataset.lv = String(lv);
    el.innerHTML = html;
    stack.append(el);
    visible += 1;
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('is-in')));
    let timer = 0;
    const close = () => {
      if (el.classList.contains('is-out')) return;
      clearTimeout(timer);
      el.classList.add('is-out');
      setTimeout(() => {
        el.remove();
        visible -= 1;
        pump();
      }, 450);
    };
    timer = setTimeout(close, kind === 'level' ? 7000 : 5600);
    el.addEventListener('click', close);
    el.addEventListener('pointerenter', () => clearTimeout(timer));
    el.addEventListener('pointerleave', () => { timer = setTimeout(close, 1800); });
  }
  function toast(item: Toast) {
    if (preview) return;
    queue.push(item);
    pump();
  }

  // Notificación de un logro desbloqueado.
  function toastAchievement(id: string) {
    const a = BY_ID.get(id);
    if (!a) return;
    toast({
      kind: 'ach',
      html: `
        <span class="toast__icon" data-r="${a.rarity}">${TROPHY}</span>
        <span class="toast__body">
          <span class="toast__kicker mono">Logro desbloqueado</span>
          <b class="toast__name">${esc(a.name)}</b>
          <span class="toast__meta mono">+${a.xp} XP · ${pad(unlocked.size)}/${pad(ACHIEVEMENTS.length)} logros</span>
        </span>`,
    });
  }

  // Toma la credencial que devolvió el servidor por algo que no es un logro.
  function takeUser(next?: PublicUser | null) {
    if (!user || !next) return;
    adopt(next);
    emit();
  }

  // Anuncia XP que no viene de logros, como una partida del arcade, y la subida de nivel si toca.
  function gainXp(next: PublicUser | null | undefined, xp: number, label: string) {
    if (!user || !next) return;
    const before = stats().level;
    adopt(next);
    emit();
    toast({
      kind: 'xp',
      html: `
        <span class="toast__icon toast__icon--coin">${COIN}</span>
        <span class="toast__body">
          <span class="toast__kicker mono">${esc(label)}</span>
          <b class="toast__name">+${num(xp)} XP</b>
          <span class="toast__meta mono">${num(user.xp)} XP · Lv ${pad(user.level)} · ${esc(levelName(user.level))}</span>
        </span>`,
    });
    if (user.level > before) toastLevel(user.level);
  }

  // Notificación de subida de nivel.
  function toastLevel(level: number) {
    const l = LEVELS[level - 1];
    if (!l) return;
    toast({
      kind: 'level',
      lv: level,
      html: `
        <span class="toast__icon toast__icon--lv"><b class="px">${pad(level)}</b></span>
        <span class="toast__body">
          <span class="toast__kicker mono">Subiste de nivel</span>
          <b class="toast__name"><span class="lv" data-lv="${level}">${esc(plain(l.name))}</span></b>
          <span class="toast__meta mono">Lv ${pad(level)} · ${esc(l.perk)}</span>
        </span>`,
    });
  }

  return {
    ACHIEVEMENTS_XP,
    LEVEL_XP,
    TROPHY,
    COIN,
    AVATAR_COLORS,
    configure(opts: { preview?: boolean } = {}) { preview = Boolean(opts.preview); },
    subscribe(fn: ProgressListener) { listeners.add(fn); },
    whenReady: () => ready,
    list: () => ACHIEVEMENTS.map((a) => ({ ...a, done: unlocked.has(a.id), at: unlocked.get(a.id) ?? null })),
    levels: () => LEVELS.map((l) => ({ ...l })),
    levelName,
    perks: (level?: number) => perksFor(level ?? (user ? stats().level : 1)),
    displayName,
    paintAvatar,
    colorLock,
    levelSpecial,
    currentUser: () => user,
    stats,
    nextStep,
    setUser,
    unlock,
    has: (id: string) => unlocked.has(id),
    hasSeen: (id: string) => seen.has(id),
    seenCount: () => seen.size,
    markSeen,
    setIndex,
    clearLocal,
    applyCopy,
    toastAchievement,
    toastLevel,
    takeUser,
    gainXp,
    lineThumb,
    lastPayment,
    rememberPayment,
    forgetPayment,
  };
})();

export type ProgressApi = typeof DZProgress;
window.DZProgress = DZProgress;
