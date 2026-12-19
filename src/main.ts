// Tienda: visor, índice, drops, carrito, terminal, arcade, buscador, formularios y contenido de la curaduría.
import type * as Leaflet from 'leaflet';
import type {
  ArcadeGame, Cart, CartResponse, CatalogResponse, DayKey, DropsResponse, OrderStatusResponse, PublicDrop, PublicProduct,
  PublicUser, SiteContent, SiteLink, SiteResponse, SiteZone, SuggestResponse, UserResponse,
} from '../lib/types.ts';

interface Point {
  x: number;
  y: number;
}

interface State {
  products: PublicProduct[];
  catalogFailed: boolean;
  page: number;
  pages: number;
  matched: number;
  known: Map<string, PublicProduct>;
  allIds: Set<string>;
  indexLoaded: boolean;
  total: number;
  drops: PublicDrop[];
  dropsLoaded: boolean;
  selectedId: string | null;
  size: Map<string, string>;
  query: string;
  owned: Set<string>;
  slots: number;
  user: PublicUser | null;
  site: SiteContent | null;
  counts: { counts: Record<string, number>; total: number } | null;
  cart?: Cart;
}

// Comando de la terminal; con keep la terminal queda abierta.
interface CommandResult {
  keep: true;
  error?: string;
  out?: string;
}
interface Command {
  cmd: string;
  arg?: string;
  desc: string | (() => string);
  admin?: boolean;
  run(q: string): CommandResult | null | void;
}

// Arcade: lo que cada juego le da a la máquina.
type Dir = 'up' | 'down' | 'left' | 'right';
type GameMode = 'idle' | 'ready' | 'playing' | 'over';
interface Game {
  score: number;
  total: number;
  aim?: boolean;
  steer?: boolean;
  reset(): void;
  respawn(): void;
  launch?(): void;
  key(k: Dir, down: boolean): void;
  release?(): void;
  pointer?(x: number): void;
  update(dt: number, ready: boolean): 'died' | 'cleared' | 'over' | null;
  draw(mode: GameMode): void;
}
interface GameInfo {
  name: string;
  unit: string;
  lives: number;
  per: number;
  make: () => Game;
  start: string;
  rules: string[];
}
interface Brick extends Point {
  w: number;
  h: number;
  alive: boolean;
  color: string;
}
interface Walker extends Point {
  dir: Point | null;
  next?: Point;
  prog: number;
}
interface Ghost extends Walker {
  color: string;
  i: number;
  home: boolean;
  releaseAt: number;
  scared: boolean;
}

// Buscador: lugares fijos y tipos de resultado.
interface Place {
  label: () => string;
  desc: () => string;
  keys: string;
  go?: string;
  href?: string;
  run?: () => void;
  admin?: boolean;
}
type SeekHit = { score: number } & (
  | { type: 'pieza'; product: PublicProduct }
  | { type: 'drop'; drop: PublicDrop }
  | { type: 'zona'; zone: SiteZone }
  | { type: 'seccion'; place: Place }
);
type SeekItem =
  | SeekHit
  | { type: 'zona'; zone: SiteZone }
  | { type: 'todas'; matched: number }
  | { type: 'encargo' }
  | { type: 'reciente'; text: string };
type SeekGroup = [SeekItem['type'], SeekItem[]];
interface SeekOption {
  html: string;
  run: () => void;
  extra: string;
}

// Fila del horario en Visítanos.
interface HoursRow {
  from: string;
  to: string;
  label: string;
  open: boolean;
  days: number[];
  festivo?: boolean;
  note?: string;
}

(() => {
  'use strict';

  const $ = <T extends Element = HTMLElement>(sel: string, ctx: ParentNode = document) => ctx.querySelector(sel) as T;
  const $$ = <T extends Element = HTMLElement>(sel: string, ctx: ParentNode = document) => Array.from(ctx.querySelectorAll<T>(sel));
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const desktop = window.matchMedia('(min-width: 1024px)');

  const term = document.getElementById('term')!;
  const ICONS = new Set(['mecha', 'd20', 'book', 'pad', 'cards', 'helmet', 'cart', 'shirt', 'meeple', 'cap', 'wallet', 'bag']);
  const RARITY = ['', 'Común', 'Poco común', 'Rara', 'Épica', 'Legendaria', 'Mítica'];
  // Zonas del índice; la curaduría las define y hasta que llegan se usan las de partida.
  let zoneList: SiteZone[] = [
    { key: 'figuras', label: 'Figuras', color: '#3db8f5' },
    { key: 'manga', label: 'Manga', color: '#ff5c9d' },
    { key: 'retro', label: 'Retro', color: '#ffb238' },
    { key: 'tcg', label: 'TCG & rol', color: '#a78bfa' },
    { key: 'mesa', label: 'Mesa', color: '#4ade80' },
    { key: 'merch', label: 'Merch', color: '#ff7849' },
  ];
  const ZONES = Object.fromEntries(zoneList.map((z) => [z.key, z.label]));
  const MAX_SLOTS = 30;
  const MAX_QTY = 5;
  const HEX_RE = /^#[0-9a-f]{6}$/i;
  // Dentro de la curaduría la tienda se abre en un iframe como vista previa en vivo.
  const PREVIEW = new URLSearchParams(window.location.search).has('preview') && window.parent !== window;

  // Escapa texto para meterlo en HTML.
  const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (c) => (
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>)[c]
  ));
  // Dinero en pesos con el formato de Colombia.
  const money = (cents: number) => {
    const whole = cents % 100 === 0;
    return `$${(cents / 100).toLocaleString('es-CO', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
  };
  const num = (n: number) => Number(n).toLocaleString('en-US');
  // Quita tildes y pasa a minúsculas.
  const fold = (s: string) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  // Número de entrada de la pieza, sacado de su SKU.
  const entryNo = (p: PublicProduct) => (p.sku || '').replace(/\D/g, '') || '—';
  // Color de la pieza: el propio o el de su zona.
  const hexOf = (p: PublicProduct) => {
    const n = Number.parseInt(entryNo(p), 10);
    return Number.isNaN(n) ? '' : `0x${n.toString(16).toUpperCase().padStart(4, '0')}`;
  };
  // Desplaza la página hasta una sección.
  const goTo = (sel: string) => $(sel)?.scrollIntoView({ behavior: reduceMotion.matches ? 'auto' : 'smooth' });
  // Color propio de la pieza, si la curaduría le puso uno.
  const toneOf = (p: PublicProduct) => (HEX_RE.test(p.tone ?? '') ? p.tone : null);


  // Llama a la API; si no hay internet o el servidor falla, lanza un mensaje claro.
  async function api<T>(path: string, { method = 'GET', body }: { method?: string; body?: unknown } = {}): Promise<T> {
    let res: Response;
    try {
      res = await fetch(path, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        credentials: 'same-origin',
      });
    } catch {
      throw new Error('No pudimos conectar con el archivo. Revisa tu internet y vuelve a intentarlo.');
    }
    let data: any = null;
    try {
      data = await res.json();
    } catch {
    }
    if (!res.ok) throw new Error(data?.error || 'El archivo no respondió. Vuelve a intentarlo en un momento.');
    return data;
  }

  // Barra de estado: avisos en cola, uno a la vez.
  const statusbar = $('#statusbar');
  const statusTag = $('#statusbar-tag');
  const statusMsg = $('#statusbar-msg');
  const queue: { msg: string; tone: string; tag?: string }[] = [];
  let showing = false;

  // Muestra el siguiente aviso de la cola.
  function nextNotice() {
    const item = queue.shift();
    if (!item) {
      statusbar.classList.remove('is-on');
      showing = false;
      return;
    }
    showing = true;
    statusTag.textContent = item.tag ?? (item.tone === 'error' ? 'err' : 'ok');
    statusMsg.textContent = item.msg;
    statusbar.classList.toggle('is-error', item.tone === 'error');
    statusbar.classList.add('is-on');
    setTimeout(nextNotice, item.tone === 'error' ? 4200 : 2800);
  }
  // Pone un aviso en la cola.
  function notify(msg: string, { tone = 'ok', tag }: { tone?: string; tag?: string } = {}) {
    queue.push({ msg, tone, tag });
    if (!showing) nextNotice();
  }

  // Fecha de la edición en el pie.
  const today = $<HTMLTimeElement>('#today');
  if (today) {
    const d = new Date();
    today.dateTime = d.toISOString().slice(0, 10);
    today.textContent = `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${String(d.getFullYear()).slice(2)}`;
  }
  const stillBtn = $('#still-toggle');
  // Botón del pie para pausar y reanudar las animaciones; la elección se guarda en el navegador.
  const paintStill = () => {
    stillBtn.textContent = document.documentElement.classList.contains('is-still') ? 'Reanudar animaciones' : 'Pausar animaciones';
  };
  if (stillBtn) {
    paintStill();
    stillBtn.addEventListener('click', () => {
      const on = document.documentElement.classList.toggle('is-still');
      try {
        if (on) localStorage.setItem('dz.still', '1');
        else localStorage.removeItem('dz.still');
      } catch {
      }
      paintStill();
    });
  }
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  $$('[data-term-key]').forEach((el) => { el.textContent = isMac ? '⌘ K' : 'Ctrl K'; });

  const PER_PAGE = 10;
  // Estado de la tienda: piezas, zona, página, carrito, drops y pieza en el visor.
  const state: State = {
    products: [],
    catalogFailed: false,
    page: 1,
    pages: 1,
    matched: 0,
    known: new Map(),
    allIds: new Set(),
    indexLoaded: false,
    total: 0,
    drops: [],
    dropsLoaded: false,
    selectedId: null,
    size: new Map(),
    query: '',
    owned: new Set(),
    slots: 0,
    user: null,
    site: null,
    counts: null,
  };

  // Busca una pieza aunque esté en otra página o zona, o venga de un drop.
  const findProduct = (id: string | null) => state.products.find((p) => p.id === id)
    ?? state.known.get(id!)
    ?? state.drops.flatMap((d) => d.items).find((p) => p.id === id)
    ?? null;
  // Drops activos que traen esta pieza.
  const dropsWith = (id: string) => state.drops.filter((d) => d.items.some((p) => p.id === id));
  // Lugar de la pieza en el índice filtrado, como «13 / 27».
  function positionOf(id: string) {
    const i = state.products.findIndex((p) => p.id === id);
    return i >= 0 ? `${pad((state.page - 1) * PER_PAGE + i + 1)} / ${pad(state.matched)}` : '';
  }

  // Rareza en cuadros, de 1 a 5.
  const pips = (rarity: number) => {
    const r = Math.min(6, Math.max(1, Number(rarity) || 1));
    const cells = Array.from({ length: Math.max(5, r) }, (_, k) => `<i${k < r ? ' class="on"' : ''}></i>`).join('');
    return `<span class="pips" data-r="${r}" aria-hidden="true">${cells}</span>`;
  };
  // Nombre de la rareza con su color.
  const rarityLabel = (r: number) => `<span class="rar" data-r="${r}">${RARITY[r]}</span>`;

  // Etiqueta de la pieza: Nuevo, Últimas, Oferta o Agotada.
  function tagFor(p: PublicProduct) {
    switch (p.badge) {
      case 'nuevo': return { text: 'Nuevo', tone: 'new' };
      case 'ultimas': return { text: `Últimas ${p.stock}`, tone: 'warn' };
      case 'oferta':
        return {
          text: p.compareAtCents! > p.priceCents ? `−${Math.round((1 - p.priceCents / p.compareAtCents!) * 100)}%` : 'Oferta',
          tone: 'hot',
        };
      default: return null;
    }
  }

  // Texto de existencias de la pieza.
  function stockText(p: PublicProduct) {
    if (p.stock <= 0) return 'Agotado';
    const sizes = (p.sizes ?? []).filter((s) => s.stock > 0).length;
    return p.sizes ? `${p.stock} en stock · ${sizes} ${sizes === 1 ? 'talla' : 'tallas'}` : `${p.stock} en stock`;
  }

  // Etiqueta y estado del botón de compra; con tallas espera a que se elija una.
  function buyState(p: PublicProduct) {
    if (p.stock <= 0) return { label: 'Agotado', disabled: true };
    if (!p.sizes) return { label: 'Al carrito', disabled: false };
    const size = state.size.get(p.id);
    return size ? { label: `Al carrito · ${size}`, disabled: false } : { label: 'Elige tu talla', disabled: true };
  }

  // Drops: cuenta regresiva, ahorro y estado del botón del bundle.
  function formatRemaining(ms: number) {
    let t = Math.max(0, Math.floor(ms / 1000));
    const d = Math.floor(t / 86400); t %= 86400;
    const h = Math.floor(t / 3600); t %= 3600;
    return `${pad(d)}d ${pad(h)}h ${pad(Math.floor(t / 60))}m ${pad(t % 60)}s`;
  }
  const countdown = (iso: string) => {
    const left = Date.parse(iso) - Date.now();
    return left > 0 ? formatRemaining(left) : 'cerrado';
  };
  // Lo que se ahorra con el bundle frente a comprar sus piezas por separado.
  function saving(d: PublicDrop) {
    const cents = d.regularCents - d.priceCents;
    return cents > 0 ? { cents, pct: Math.round((cents / d.regularCents) * 100) } : null;
  }
  // Une una lista con comas y «y».
  const listJoin = (parts: string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} y ${parts[parts.length - 1]}` : parts[0] ?? '');
  // Cuántos drops alcanzan: manda la pieza con menos existencias.
  function dropStock(d: PublicDrop) {
    if (!d.items.length) return { left: 0, low: null };
    const low = d.items.reduce((a, b) => ((b.stock ?? 0) < (a.stock ?? 0) ? b : a));
    return { left: Math.max(0, low.stock ?? 0), low };
  }
  // Estado del botón de un drop; en rojo si no alcanzan las existencias.
  function dropBuyState(d: PublicDrop, label: string): { label: string; disabled: boolean; out?: boolean } {
    if (Date.now() >= Date.parse(d.endsAt)) return { label: 'Drop cerrado', disabled: true };
    if (dropStock(d).left <= 0) return { label: 'Drop agotado', disabled: true, out: true };
    return { label, disabled: false };
  }

  // Logros y niveles: la lógica vive en progress.ts.
  const progress = window.DZProgress;
  progress.configure({ preview: PREVIEW });
  const unlock = (id: string) => { progress.unlock(id); };
  // Escalera de niveles con su XP, nombres y beneficios.
  function renderLadder() {
    const s = progress.stats();
    const mine = state.user ? s.level : 0;
    const how = ['al crear tu credencial', `completa los ${s.total} logros`, 'con el arcade diario y tus compras', 'con el arcade diario y tus compras'];
    $('#ladder').innerHTML = progress.levels().map((l, i) => {
      const n = i + 1;
      const current = n === mine;
      return `
        <li data-lv="${n}"${current ? ' class="is-current" aria-current="step"' : ''}>
          <span class="mono muted">Lv ${pad(n)} · ${num(progress.LEVEL_XP[i])} XP</span>
          <b>${rich(l.name, true)}</b>
          <span class="ladder__perk">${esc(l.perk)}</span>
          <span class="ladder__how mono">↳ ${how[i]}</span>
          ${current ? `<span class="ladder__you mono">Tú · ${num(s.xp)} XP</span>` : ''}
        </li>`;
    }).join('');
  }

  // Registro de piezas: sin ver, vista o en el carrito.
  let seenTimer = 0;
  let seenTimerId: string | null = null;

  // Cuántas piezas del índice se han visto.
  function seenInCatalog() {
    if (!state.allIds.size) return progress.seenCount();
    let n = 0;
    state.allIds.forEach((id) => { if (progress.hasSeen(id)) n += 1; });
    return n;
  }

  // Actualiza el contador del registro.
  function updateRegistry() {
    $('#registry').textContent = `${pad(seenInCatalog())} vistas · ${pad(state.owned.size)} en el carrito`;
  }

  // Marca en el índice, el visor y el contador lo que ya se vio.
  function paintSeen() {
    $$('.row').forEach((row) => {
      const { id } = row.dataset as { id: string };
      row.classList.toggle('is-seen', progress.hasSeen(id));
      const sr = $('.row__name .sr-only', row);
      if (sr) sr.textContent = state.owned.has(id) ? ', en el carrito' : progress.hasSeen(id) ? ', vista' : '';
    });
    const p = findProduct(state.selectedId);
    if (p) $('#v-entry').textContent = entryLine(p);
    updateRegistry();
  }

  // Registra una pieza como vista.
  function markSeen(id: string) {
    if (state.selectedId === id) progress.markSeen(id);
  }

  // Visor.
  const viewer = $('#viewer');
  const stage = $('#v-stage');
  const stageIll = $('.stage__ill');
  const vSh = $('#v-sh');
  const vRot = $('#v-rot');
  const vBuy = $<HTMLButtonElement>('#v-buy');
  const vDrop = $('#v-drop');
  const vLore = $('#v-lore');
  const vPhoto = $('#v-photo');
  const vPhotoSh = $('.stage__photo-sh');
  const vImg = $<HTMLImageElement>('#v-img');
  const vPlates = $('#v-plates');
  const vZoom = $('#v-zoom');
  // Estado del zoom del visor.
  const ZOOM_MIN = 1.5;
  const ZOOM_MAX = 4;
  const ZOOM_START = 2.5;
  const clampTo = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  const zoom = { on: false, scale: ZOOM_START, ox: 50, oy: 50, pointers: new Map<number, Point>(), pinch: null as { d: number; scale: number } | null, travel: 0, moved: false };
  let sheetOpener: HTMLElement | null = null;

  const entryLine = (p: PublicProduct) => `Entrada nº ${entryNo(p)} · ${ZONES[p.category] ?? ''} · ${progress.hasSeen(p.id) ? 'registrada' : 'sin registrar'}`;

  // Pinta el precio y el botón de compra de la pieza.
  function renderBuy(p: PublicProduct) {
    const { label, disabled } = buyState(p);
    vBuy.dataset.add = p.id;
    vBuy.dataset.name = p.name;
    vBuy.dataset.size = p.sizes ? state.size.get(p.id) ?? '' : '';
    if (vBuy.getAttribute('aria-busy') !== 'true') {
      vBuy.textContent = label;
      vBuy.disabled = disabled;
    }
    vBuy.classList.toggle('is-out', p.stock <= 0);
    paintSizes(p);
    paintPerk(p);
  }

  // Tallas: una casilla por talla; las agotadas se ven tachadas.
  const sizeList = $('#v-size-list');
  // Pinta las tallas de la pieza.
  function paintSizes(p: PublicProduct) {
    const box = $('#v-sizes');
    box.hidden = !p?.sizes;
    if (box.hidden) return;
    const chosen = state.size.get(p.id);
    sizeList.innerHTML = p.sizes!.map((s) => {
      const note = s.stock <= 0 ? ', agotada' : s.stock <= 3 ? `, quedan ${s.stock}` : '';
      return `<button class="size" type="button" role="radio" data-size="${esc(s.size)}" aria-checked="${s.size === chosen}" aria-label="Talla ${esc(s.size)}${note}"${s.stock <= 0 ? ' disabled' : ''}>${esc(s.size)}</button>`;
    }).join('');
    const pick = p.sizes!.find((s) => s.size === chosen);
    $('#v-size-note').textContent = pick
      ? `${pick.stock <= 3 ? `quedan ${pick.stock}` : `${pick.stock} disponibles`} en ${pick.size}`
      : p.sizes!.some((s) => s.stock <= 0) ? 'tachadas = agotadas' : '';
  }
  sizeList.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-size]');
    const p = findProduct(state.selectedId);
    if (!btn || btn.disabled || !p) return;
    state.size.set(p.id, btn.dataset.size!);
    renderBuy(p);
    $(`[data-size="${CSS.escape(btn.dataset.size!)}"]`, sizeList)?.focus();
  });

  // Precio con el descuento del nivel, redondeado al peso como en el servidor.
  const withPct = (cents: number, pct: number) => cents - Math.round((cents * pct) / 10000) * 100;
  const levelNow = () => progress.levelName(progress.stats().level);
  // Bajo el precio: lo que paga esta credencial con su nivel.
  function paintPerk(p: PublicProduct) {
    const el = $('#v-perk');
    const { productPct } = progress.perks();
    el.hidden = !productPct || !p || p.stock <= 0;
    if (!el.hidden) el.textContent = `Con tu nivel ${levelNow()}: ${money(withPct(p.priceCents, productPct))} al pagar (−${productPct}%)`;
  }
  // En un drop: lo que pagaría Leyenda o Mítico.
  function dropPerk(d: PublicDrop) {
    const { dropPct } = progress.perks();
    return dropPct ? `${levelNow()}: ${money(withPct(d.priceCents, dropPct))} al pagar (−${dropPct}% más)` : '';
  }

  // En la ficha: los drops que traen esta pieza y lo que se ahorra con el bundle.
  function renderPieceDrops(p: PublicProduct) {
    const list = dropsWith(p.id);
    vDrop.hidden = !list.length;
    vDrop.innerHTML = list.map((d) => {
      const others = d.items.filter((x) => x.id !== p.id).map((x) => `<b>${esc(x.name)}</b>`);
      const save = saving(d);
      const { label, disabled, out } = dropBuyState(d, 'Añadir el drop');
      return `
        <div class="plate__drop-item">
          <p class="mono plate__drop-line"><span>En el drop #${pad(d.number, 3)} · ${esc(d.title)}</span><span>cierra en <b data-ends="${esc(d.endsAt)}">${countdown(d.endsAt)}</b></span></p>
          <p class="plate__drop-deal">Llévala junto con ${listJoin(others)}: las ${d.items.length} piezas por <b>${money(d.priceCents)}</b> en lugar de <s>${money(d.regularCents)}</s>${save ? ` · ahorras ${money(save.cents)} (−${save.pct}%)` : ''}.${dropPerk(d) ? ` <span class="drop__perk mono">${dropPerk(d)}</span>` : ''}</p>
          <div class="plate__drop-actions">
            <button class="btn btn--drop${out ? ' is-out' : ''}" type="button" data-add-drop="${esc(d.code)}"${disabled ? ' disabled' : ''}>${label}</button>
            <button class="link mono" type="button" data-goto-drop="${esc(d.code)}">Ver el drop ↓</button>
          </div>
        </div>`;
    }).join('');
  }

  // Efecto de escaneo al cambiar de pieza, si no se pidió reducir el movimiento.
  function scanStage() {
    if (reduceMotion.matches) return;
    stage.classList.remove('is-swap');
    void stage.offsetWidth;
    stage.classList.add('is-swap');
  }

  // Fotos recortadas al contorno de la pieza con photo.ts.
  const trimmed = (url: string) => (window.DZPhoto ? window.DZPhoto.trimmed(url) : Promise.resolve(url));
  let plateTicket = 0;
  // Muestra una lámina de la pieza.
  function showPlate(p: PublicProduct, i: number) {
    const img = p.images[i];
    const ticket = ++plateTicket;
    setZoom(false);
    vImg.alt = p.images.length > 1 ? `${p.name}, lámina ${i + 1} de ${p.images.length}` : p.name;
    vPhoto.classList.toggle('is-cutout', Boolean(img.cutout));
    vPhoto.classList.add('is-loading');
    $$('button', vPlates).forEach((b, k) => b.setAttribute('aria-pressed', String(k === i)));
    trimmed(img.url).then((src) => {
      if (ticket !== plateTicket) return;
      vImg.src = src;
      vPhoto.style.setProperty('--photo', `url("${src}")`);
      (vImg.decode?.() ?? Promise.resolve()).catch(() => {}).then(() => {
        if (ticket === plateTicket) vPhoto.classList.remove('is-loading');
      });
    });
  }

  // Pinta las fotos de la pieza; con varias aparecen las láminas 01, 02, 03…
  function renderPhotos(p: PublicProduct) {
    const images = p.images ?? [];
    stage.classList.toggle('has-photo', images.length > 0);
    vPhoto.hidden = !images.length;
    vPlates.hidden = images.length < 2;
    vZoom.hidden = !images.length;
    vPlates.innerHTML = images.length < 2 ? '' : images
      .map((_, k) => `<button type="button" data-plate="${k}" aria-label="Lámina ${k + 1}">${pad(k + 1)}</button>`)
      .join('');
    if (images.length) {
      showPlate(p, 0);
      images.slice(1).forEach((img) => trimmed(img.url));
    } else {
      plateTicket += 1;
      vImg.removeAttribute('src');
    }
  }

  vPlates.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-plate]');
    const p = findProduct(state.selectedId);
    if (!btn || !p?.images?.length) return;
    showPlate(p, Number(btn.dataset.plate));
    scanStage();
  });

  // Pinta la ficha completa de la pieza en el visor.
  function renderViewer(p: PublicProduct) {
    const changed = state.selectedId !== p.id;
    state.selectedId = p.id;
    viewer.classList.remove('is-empty', 'is-secret');
    viewer.dataset.zone = p.category;
    if (toneOf(p)) viewer.style.setProperty('--tone', toneOf(p));
    else viewer.style.removeProperty('--tone');
    renderPhotos(p);

    const icon = ICONS.has(p.icon) ? p.icon : 'mecha';
    $('#v-ill').setAttribute('href', `#i-${icon}`);
    vSh.setAttribute('href', `#i-${icon}`);
    if (changed) scanStage();

    $('#v-kicker').textContent = 'Visor';
    $('#v-pos').textContent = positionOf(p.id);
    $('#v-fig').textContent = `fig. ${entryNo(p)} · ${hexOf(p)}`;
    $('#v-zone').textContent = ZONES[p.category] ?? '';
    $('#v-entry').textContent = entryLine(p);
    $('#v-title').textContent = p.name;
    vLore.textContent = p.lore ? `“${p.lore}”` : '';
    vLore.hidden = !p.lore;

    const rarity = Math.min(5, Math.max(1, Number(p.rarity) || 1));
    const specs = [
      ['Material', esc(p.subtitle)],
      ['Rareza', `${pips(rarity)}${rarityLabel(rarity)}`],
      ['Existencias', p.stock <= 0 ? '<span class="is-out">Agotado</span>' : esc(stockText(p))],
      ['SKU', esc(p.sku)],
    ];
    $('#v-specs').innerHTML = specs.map(([dt, dd]) => `<div><dt>${dt}</dt><dd>${dd}</dd></div>`).join('');

    $('#v-price').textContent = money(p.priceCents);
    $('#v-old').textContent = p.compareAtCents! > p.priceCents ? money(p.compareAtCents!) : '';

    renderPieceDrops(p);
    renderBuy(p);
    markSelected();
  }

  // Entrada 0000: la reliquia secreta del código Konami.
  function renderSecret() {
    state.selectedId = '__secret';
    $('#v-perk').hidden = true;
    $('#v-sizes').hidden = true;
    viewer.classList.remove('is-empty');
    viewer.classList.add('is-secret');
    delete viewer.dataset.zone;
    viewer.style.setProperty('--tone', 'var(--c-cyan)');
    setZoom(false);
    vZoom.hidden = true;
    vPhoto.hidden = true;
    vPlates.hidden = true;
    scanStage();
    $('#v-kicker').textContent = 'Entrada 0000';
    $('#v-pos').textContent = '?? / ??';
    $('#v-fig').textContent = 'fig. 0000 · 0x0000';
    $('#v-zone').textContent = 'Zona oculta';
    $('#v-entry').textContent = 'Entrada nº 0000 · Reliquia perdida · registrada';
    $('#v-title').textContent = 'El sueño original';
    vLore.textContent = '“No está a la venta. Nunca lo estuvo. Pero ahora sabes que existe.”';
    vLore.hidden = false;
    $('#v-specs').innerHTML = [
      ['Material', 'Píxeles · sprite de 32 × 32'],
      ['Rareza', `${pips(6)}${rarityLabel(6)}`],
      ['Existencias', '1 de 1'],
      ['SKU', 'DZ-0000'],
    ].map(([dt, dd]) => `<div><dt>${dt}</dt><dd>${dd}</dd></div>`).join('');
    $('#v-price').textContent = '∞';
    $('#v-old').textContent = '';
    vDrop.hidden = true;
    delete vBuy.dataset.add;
    vBuy.textContent = 'No está a la venta';
    vBuy.disabled = true;
    vBuy.classList.remove('is-out');
    markSelected();
    if (!desktop.matches) openSheet();
  }

  // Marca en el índice la pieza que está en el visor.
  function markSelected() {
    $$('.row').forEach((row) => {
      if (desktop.matches && row.dataset.id === state.selectedId) row.setAttribute('aria-current', 'true');
      else row.removeAttribute('aria-current');
    });
  }

  // Lleva una pieza al visor; solo cambia al elegirla, no al pasar el ratón.
  function select(id: string, { open = false } = {}) {
    const p = findProduct(id);
    if (!p) return;
    if (p.id !== state.selectedId) renderViewer(p);
    if (seenTimerId !== p.id) {
      clearTimeout(seenTimer);
      seenTimerId = p.id;
      seenTimer = setTimeout(() => {
        seenTimerId = null;
        markSeen(p.id);
      }, 650);
    }
    if (open && !desktop.matches) openSheet();
  }

  // Inspección: la pieza gira siguiendo el cursor y su copia en degradado da profundidad.
  const signed = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1).padStart(4, '0')}`;
  stage.addEventListener('pointermove', (e) => {
    if (zoom.on || e.pointerType !== 'mouse' || reduceMotion.matches || viewer.matches('.is-empty, .is-secret')) return;
    const r = stage.getBoundingClientRect();
    const nx = (e.clientX - r.left) / r.width - 0.5;
    const ny = (e.clientY - r.top) / r.height - 0.5;
    const ry = nx * 26;
    const rx = -ny * 18;
    stage.classList.add('is-inspecting');
    const tilt = `rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`;
    stageIll.style.transform = tilt;
    vPhoto.style.transform = tilt;
    vSh.setAttribute('transform', `translate(${(-3 - nx * 7).toFixed(2)} ${(4 - ny * 7).toFixed(2)})`);
    vPhotoSh.style.transform = `translate(${(-2.5 - nx * 5).toFixed(2)}%, ${(3.5 - ny * 5).toFixed(2)}%)`;
    vRot.textContent = `rot x ${signed(rx)}° y ${signed(ry)}°`;
  });
  stage.addEventListener('pointerleave', () => {
    stage.classList.remove('is-inspecting');
    stageIll.style.transform = '';
    vPhoto.style.transform = '';
    vSh.setAttribute('transform', 'translate(-3 4)');
    vPhotoSh.style.transform = '';
    vRot.textContent = 'inspeccionar';
  });

  // Zoom del visor: límites para que la foto no se salga del marco.
  function zoomBounds() {
    const w = vImg.offsetWidth || 1;
    const h = vImg.offsetHeight || 1;
    const ratio = (vImg.naturalWidth || w) / (vImg.naturalHeight || h);
    const x = ((w - Math.min(w, h * ratio)) / 2 / w) * 100;
    const y = ((h - Math.min(h, w / ratio)) / 2 / h) * 100;
    return { x0: x, x1: 100 - x, y0: y, y1: 100 - y };
  }
  // Aplica el aumento y el punto de enfoque.
  function paintZoom() {
    const b = zoomBounds();
    zoom.ox = clampTo(zoom.ox, b.x0, b.x1);
    zoom.oy = clampTo(zoom.oy, b.y0, b.y1);
    vImg.style.transformOrigin = `${zoom.ox.toFixed(2)}% ${zoom.oy.toFixed(2)}%`;
    vImg.style.transform = zoom.on ? `scale(${zoom.scale.toFixed(2)})` : '';
    vZoom.textContent = zoom.on ? `×${zoom.scale.toFixed(1)} · salir` : 'zoom +';
    vZoom.setAttribute('aria-pressed', String(zoom.on));
    vZoom.setAttribute('aria-label', zoom.on ? `Salir del zoom (×${zoom.scale.toFixed(1)})` : 'Ampliar la foto');
  }
  // Lleva el centro del aumento a un punto de la pantalla.
  function aimZoom(x: number, y: number) {
    const s = stage.getBoundingClientRect();
    zoom.ox = ((x - s.left - vPhoto.offsetLeft - vImg.offsetLeft) / (vImg.offsetWidth || 1)) * 100;
    zoom.oy = ((y - s.top - vPhoto.offsetTop - vImg.offsetTop) / (vImg.offsetHeight || 1)) * 100;
  }
  // Activa o quita el zoom.
  function setZoom(on: boolean, at: Point | null = null) {
    const can = stage.classList.contains('has-photo') && !viewer.matches('.is-empty, .is-secret') && vImg.hasAttribute('src');
    zoom.on = Boolean(on) && can;
    zoom.scale = ZOOM_START;
    zoom.pointers.clear();
    zoom.pinch = null;
    if (zoom.on) {
      stage.classList.remove('is-inspecting');
      stageIll.style.transform = '';
      vPhoto.style.transform = '';
      vPhotoSh.style.transform = '';
      if (at) aimZoom(at.x, at.y);
      else [zoom.ox, zoom.oy] = [50, 50];
    }
    stage.classList.toggle('is-zoom', zoom.on);
    stage.classList.remove('is-panning');
    vRot.textContent = 'inspeccionar';
    paintZoom();
  }
  // Distancia entre dos dedos, para el zoom con pellizco.
  const spread = () => {
    const [a, b] = [...zoom.pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y) || 1;
  };

  vZoom.addEventListener('click', () => setZoom(!zoom.on));
  vPhoto.addEventListener('click', (e) => {
    if (zoom.moved) { zoom.moved = false; return; }
    setZoom(!zoom.on, { x: e.clientX, y: e.clientY });
  });
  stage.addEventListener('pointerdown', (e) => {
    if (!zoom.on || e.pointerType === 'mouse') return;
    zoom.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (zoom.pointers.size === 1) { zoom.travel = 0; zoom.moved = false; }
    zoom.pinch = zoom.pointers.size === 2 ? { d: spread(), scale: zoom.scale } : null;
    stage.classList.add('is-panning');
  });
  stage.addEventListener('pointermove', (e) => {
    if (!zoom.on) return;
    if (e.pointerType === 'mouse') {
      aimZoom(e.clientX, e.clientY);
      paintZoom();
      return;
    }
    const prev = zoom.pointers.get(e.pointerId);
    if (!prev) return;
    const now = { x: e.clientX, y: e.clientY };
    zoom.pointers.set(e.pointerId, now);
    zoom.travel += Math.hypot(now.x - prev.x, now.y - prev.y);
    if (zoom.travel > 8) zoom.moved = true;
    if (zoom.pinch && zoom.pointers.size === 2) {
      zoom.scale = clampTo(zoom.pinch.scale * (spread() / zoom.pinch.d), ZOOM_MIN, ZOOM_MAX);
    } else if (zoom.pointers.size === 1) {
      const k = 100 / (zoom.scale - 1);
      zoom.ox -= ((now.x - prev.x) / (vImg.offsetWidth || 1)) * k;
      zoom.oy -= ((now.y - prev.y) / (vImg.offsetHeight || 1)) * k;
    }
    paintZoom();
  });
  (['pointerup', 'pointercancel'] as const).forEach((type) => stage.addEventListener(type, (e) => {
    zoom.pointers.delete(e.pointerId);
    if (zoom.pointers.size < 2) zoom.pinch = null;
    if (!zoom.pointers.size) stage.classList.remove('is-panning');
  }));
  stage.addEventListener('wheel', (e) => {
    if (!zoom.on) return;
    e.preventDefault();
    zoom.scale = clampTo(zoom.scale * Math.exp(-e.deltaY * 0.0015), ZOOM_MIN, ZOOM_MAX);
    aimZoom(e.clientX, e.clientY);
    paintZoom();
  }, { passive: false });
  vZoom.addEventListener('keydown', (e) => {
    if (!zoom.on) return;
    const step = ({ ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8] } as Record<string, number[]>)[e.key];
    if (step) {
      e.preventDefault();
      zoom.ox += step[0];
      zoom.oy += step[1];
    } else if (e.key === '+' || e.key === '=' || e.key === '-') {
      e.preventDefault();
      zoom.scale = clampTo(zoom.scale + (e.key === '-' ? -0.5 : 0.5), ZOOM_MIN, ZOOM_MAX);
    } else return;
    paintZoom();
  });

  // Elemento al que vuelve el foco al cerrar un panel.
  const openerFor = (fallback: HTMLElement | null) => (term.contains(document.activeElement) ? fallback : document.activeElement as HTMLElement | null);

  const layers: HTMLElement[][] = [];
  let walled: HTMLElement[] = [];
  // Deja inerte todo lo que está fuera del panel abierto, para que Tab no se salga de él.
  function wallOff(keep?: HTMLElement[]) {
    walled.forEach((el) => { el.inert = false; });
    walled = [];
    if (!keep) return;
    const path = new Set<Element>();
    keep.forEach((k) => { for (let n: HTMLElement | null = k; n && n !== document.body; n = n.parentElement) path.add(n); });
    const visit = (parent: Element) => {
      for (const child of parent.children as HTMLCollectionOf<HTMLElement>) {
        if (keep.includes(child)) continue;
        if (path.has(child)) visit(child);
        else if (!child.inert && !child.matches('script, style, link, template, .toasts, [role="status"]')) {
          child.inert = true;
          walled.push(child);
        }
      }
    };
    visit(document.body);
  }
  // Abre una capa: el visor, el carrito, el menú o la terminal.
  function openLayer(...keep: HTMLElement[]) {
    const i = layers.findIndex((l) => l[0] === keep[0]);
    if (i >= 0) layers.splice(i, 1);
    layers.push(keep);
    wallOff(keep);
  }
  // Cierra una capa y devuelve el acceso a la anterior.
  function closeLayer(el: HTMLElement) {
    const i = layers.findIndex((l) => l[0] === el);
    if (i >= 0) layers.splice(i, 1);
    wallOff(layers[layers.length - 1]);
  }

  // Abre la hoja del visor en el celular.
  function openSheet() {
    sheetOpener = openerFor(null);
    viewer.classList.add('is-open');
    viewer.setAttribute('role', 'dialog');
    viewer.setAttribute('aria-modal', 'true');
    document.body.classList.add('is-locked');
    openLayer(viewer);
    $('.viewer__close').focus();
  }
  // Cierra la hoja del visor y devuelve el foco.
  function closeSheet() {
    if (!viewer.classList.contains('is-open')) return;
    setZoom(false);
    viewer.classList.remove('is-open');
    viewer.removeAttribute('role');
    viewer.removeAttribute('aria-modal');
    document.body.classList.remove('is-locked');
    closeLayer(viewer);
    if (sheetOpener?.isConnected) sheetOpener.focus();
  }
  $('.viewer__close').addEventListener('click', closeSheet);
  desktop.addEventListener('change', () => {
    closeSheet();
    markSelected();
  });

  // Índice de piezas.
  const listEl = $('#products');
  const listStatus = $('#products-status');
  const productsCount = $('#products-count');
  const zonesEl = $('#zones');
  let catalogRequest = 0;
  let keyboardSteps = 0;

  // Fila de una pieza en el índice.
  function rowHtml(p: PublicProduct, i: number) {
    const soldOut = p.stock <= 0;
    const tag = soldOut ? { text: 'Agotado', tone: 'out' } : tagFor(p);
    const action = soldOut ? `${p.name}: agotado` : `Añadir ${p.name} al carrito`;
    const inDrop = dropsWith(p.id).length > 0;
    const flags = `${progress.hasSeen(p.id) ? ' is-seen' : ''}${state.owned.has(p.id) ? ' is-owned' : ''}`;
    const srState = state.owned.has(p.id) ? ', en el carrito' : progress.hasSeen(p.id) ? ', vista' : '';
    const tone = toneOf(p) ? `;--tone:${toneOf(p)}` : '';
    return `
      <li class="row${flags}" data-id="${esc(p.id)}" data-zone="${esc(p.category)}" style="--i:${i}${tone}">
        <button class="row__main" type="button" aria-controls="viewer">
          <span class="row__n mono"><i class="mark" aria-hidden="true"></i>${esc(entryNo(p))}</span>
          <span class="row__thumb" aria-hidden="true">${thumb(p)}</span>
          <span class="row__name">${esc(p.name)}${tag ? `<span class="row__tag" data-tone="${tag.tone}">${esc(tag.text)}</span>` : ''}${inDrop ? '<span class="row__tag" data-tone="drop">Drop</span>' : ''}<span class="sr-only">${srState}</span></span>
          <span class="row__zone mono">${esc(p.subtitle)}</span>
          <span class="row__rar">${pips(p.rarity)}</span>
          <span class="row__price mono">${money(p.priceCents)}</span>
        </button>
        <button class="row__add" type="button" ${p.sizes ? `data-pick-size="${esc(p.id)}"` : `data-add="${esc(p.id)}"`} data-name="${esc(p.name)}" aria-label="${esc(p.sizes && !soldOut ? `Elegir la talla de ${p.name}` : action)}"${soldOut ? ' disabled' : ''}>
          <svg aria-hidden="true"><use href="#u-cart"/></svg>
        </button>
      </li>`;
  }

  // Mensaje del índice: cargando, vacío o error.
  function setListStatus(html: string, stateName?: string) {
    listStatus.innerHTML = html;
    listStatus.hidden = !html;
    if (stateName) listStatus.dataset.state = stateName;
    else delete listStatus.dataset.state;
  }

  // Pinta las filas del índice.
  function renderList() {
    if (state.catalogFailed) return;
    const items = state.products;
    listEl.innerHTML = items.map(rowHtml).join('');
    productsCount.textContent = `${pad(state.matched)} ${state.matched === 1 ? 'entrada' : 'entradas'}`;
    if (items.length) setListStatus('');
    else if (state.query.trim()) setListStatus(`&gt; 0 coincidencias para “${esc(state.query.trim())}”. Ni con un 20 natural.`);
    else setListStatus(`&gt; ${esc(copy('indice.empty', 'esta zona está vacía por ahora. Vuelve el viernes.'))}`);
    markSelected();
    if (items.some((p) => p.id === state.selectedId)) $('#v-pos').textContent = positionOf(state.selectedId!);
    renderPager();
  }

  // Páginas del índice: anterior, números y siguiente.
  const pager = $('#pager');
  function paintPager(el: HTMLElement, page: number, pages: number) {
    el.hidden = pages <= 1;
    if (pages <= 1) {
      el.innerHTML = '';
      return;
    }
    const nums: (number | string)[] = [];
    for (let n = 1; n <= pages; n += 1) {
      if (n === 1 || n === pages || Math.abs(n - page) <= 1) nums.push(n);
      else if (nums[nums.length - 1] !== '…') nums.push('…');
    }
    el.innerHTML = `
      <button class="pager__step" type="button" data-page="${page - 1}"${page === 1 ? ' disabled' : ''}>← Anterior</button>
      <ol class="pager__list" role="list">${nums.map((n) => (n === '…'
        ? '<li class="pager__gap" aria-hidden="true">…</li>'
        : `<li><button class="pager__num" type="button" data-page="${n}" aria-label="Página ${n}"${n === page ? ' aria-current="page"' : ''}>${pad(n as number)}</button></li>`)).join('')}</ol>
      <button class="pager__step" type="button" data-page="${page + 1}"${page === pages ? ' disabled' : ''}>Siguiente →</button>`;
  }
  const renderPager = () => paintPager(pager, state.page, state.pages);
  const currentZone = () => $('.zone[aria-pressed="true"]', zonesEl)?.dataset.filter ?? 'todo';
  pager.addEventListener('click', async (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-page]');
    if (!btn || btn.disabled) return;
    await loadCatalog(currentZone(), { page: Number(btn.dataset.page), scroll: true });
    $('#indice-title').focus({ preventScroll: true });
  });

  // Cuántas piezas hay en cada zona.
  function renderCounts(counts: Record<string, number>, total: number) {
    state.counts = { counts, total };
    $$('[data-count]').forEach((el) => {
      const key = el.dataset.count!;
      el.textContent = num(key === 'total' ? total : counts[key] ?? 0);
    });
  }

  // Carga una página del índice con la zona y la búsqueda elegidas.
  async function loadCatalog(category = 'todo', { page = 1, scroll = false } = {}) {
    const request = ++catalogRequest;
    listEl.setAttribute('aria-busy', 'true');
    const params = new URLSearchParams({ limit: String(PER_PAGE), page: String(page) });
    if (category !== 'todo') params.set('category', category);
    if (state.query.trim()) params.set('q', state.query.trim());
    if (!state.indexLoaded) params.set('index', '1');
    try {
      const data = await api<CatalogResponse>(`/api/catalog?${params}`);
      if (request !== catalogRequest) return;
      state.catalogFailed = false;
      state.products = data.products;
      state.page = data.page;
      state.pages = data.pages;
      state.matched = data.matched;
      state.total = data.total;
      data.products.forEach((p) => state.known.set(p.id, p));
      if (data.index) {
        state.indexLoaded = true;
        state.allIds = new Set(data.index);
        progress.setIndex(state.allIds);
      }
      renderCounts(data.counts, data.total);
      renderList();
      updateRegistry();
      if (scroll) goTo('#indice');
    } catch (err) {
      if (request !== catalogRequest) return;
      state.catalogFailed = true;
      listEl.innerHTML = '';
      setListStatus(`&gt; error: ${esc((err as Error).message)}<button class="btn" type="button" data-retry>Reintentar</button>`, 'error');
    } finally {
      if (request === catalogRequest) listEl.setAttribute('aria-busy', 'false');
    }
  }

  // Cambia de zona y vuelve a la primera página.
  function setZone(filter: string) {
    $$('.zone[data-filter]', zonesEl).forEach((z) => z.setAttribute('aria-pressed', String(z.dataset.filter === filter)));
    return loadCatalog(filter);
  }
  zonesEl.addEventListener('click', (e) => {
    const zone = (e.target as HTMLElement).closest<HTMLElement>('.zone[data-filter]');
    if (zone) setZone(zone.dataset.filter!);
  });

  // Filtros del índice: «Todo» y una pestaña por zona.
  function renderZones() {
    const current = $('.zone[aria-pressed="true"]', zonesEl)?.dataset.filter ?? 'todo';
    const active = current === 'todo' || current in ZONES ? current : 'todo';
    zonesEl.innerHTML = [
      `<button class="zone" type="button" data-filter="todo" aria-pressed="${active === 'todo'}">Todo<sup data-count="total">—</sup></button>`,
      ...zoneList.map((z) => `<button class="zone" type="button" data-filter="${esc(z.key)}" data-zone="${esc(z.key)}" aria-pressed="${active === z.key}"><span>${esc(z.label)}</span><sup data-count="${esc(z.key)}">—</sup></button>`),
    ].join('');
    if (state.counts) renderCounts(state.counts.counts, state.counts.total);
    if (active !== current) setZone('todo');
  }

  // El color de cada zona tiñe todo lo que lleva data-zone.
  function paintZoneTones() {
    let tag = $('#dz-zones');
    if (!tag) {
      tag = document.createElement('style');
      tag.id = 'dz-zones';
      document.head.append(tag);
    }
    tag.textContent = zoneList.filter((z) => HEX_RE.test(z.color)).map((z) => `[data-zone="${z.key}"]{--tone:${z.color}}`).join('\n');
  }
  renderZones();
  listStatus.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest<HTMLElement>('[data-retry]')) setZone($('.zone[aria-pressed="true"]')?.dataset.filter ?? 'todo');
  });

  // Al pasar el ratón por una fila se prepara su foto, sin mover el visor.
  listEl.addEventListener('pointerover', (e) => {
    const id = (e.target as HTMLElement).closest?.<HTMLElement>('.row')?.dataset.id;
    const url = id ? findProduct(id)?.images?.[0]?.url : null;
    if (url) trimmed(url);
  });

  // Clic o Enter en una fila la lleva al visor; en el celular abre la hoja.
  listEl.addEventListener('click', (e) => {
    const main = (e.target as HTMLElement).closest<HTMLElement>('.row__main');
    if (main) select(main.closest<HTMLElement>('.row')!.dataset.id!, { open: true });
    const pick = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-pick-size]');
    if (!pick || pick.disabled) return;
    select(pick.dataset.pickSize!, { open: true });
    if (!state.size.get(pick.dataset.pickSize!)) notify(`Elige la talla de ${pick.dataset.name}.`, { tag: 'talla' });
    requestAnimationFrame(() => $('.size:not(:disabled)', sizeList)?.focus());
  });
  // Flechas o j y k para moverse entre filas.
  listEl.addEventListener('keydown', (e) => {
    const step = ({ ArrowDown: 1, k: 1, ArrowUp: -1, j: -1 } as Record<string, number>)[e.key];
    if (!step || e.ctrlKey || e.metaKey || e.altKey) return;
    const current = (e.target as HTMLElement).closest<HTMLElement>('.row__main');
    if (!current) return;
    const mains = $$('.row__main', listEl);
    const next = mains[mains.indexOf(current) + step];
    if (next) {
      e.preventDefault();
      next.focus();
      if (desktop.matches) select(next.closest<HTMLElement>('.row')!.dataset.id!);
      keyboardSteps += 1;
      if (keyboardSteps >= 5) unlock('sin-raton');
    }
  });

  // El buscador del índice busca en todo el archivo al dejar de escribir.
  const search = $<HTMLInputElement>('#search');
  let searchTimer = 0;
  search.addEventListener('input', () => {
    state.query = search.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadCatalog(currentZone()), 250);
  });

  // Drops: bundles de piezas con precio rebajado.
  const dropsList = $('#drops-list');
  const dropsStatus = $('#drops-status');
  const dropsPager = $('#drops-pager');
  const DROPS_PER_PAGE = 2;
  let dropPage = 1;
  const dropPages = () => Math.max(1, Math.ceil(state.drops.length / DROPS_PER_PAGE));
  const noDropText = () => copy('drops.empty', 'Sin drop activo. El próximo se está cocinando.');

  // Miniatura de una pieza del bundle: su foto o su ícono.
  function thumb(p: PublicProduct) {
    if (p.images?.length) return `<img src="${esc(p.images[0].url)}" alt="" loading="lazy" decoding="async">`;
    const icon = ICONS.has(p.icon) ? p.icon : 'mecha';
    return `<svg class="ill" viewBox="-4 -4 128 128" aria-hidden="true"><use href="#i-${icon}" width="120" height="120"/></svg>`;
  }

  // Tarjeta de un drop.
  function dropCard(d: PublicDrop) {
    const save = saving(d);
    const { left } = dropStock(d);
    const { label, disabled, out } = dropBuyState(d, 'Añadir el drop al carrito');
    const pieces = d.items.map((p) => `
      <li data-zone="${esc(p.category)}"${toneOf(p) ? ` style="--tone:${toneOf(p)}"` : ''}>
        <button class="drop__piece" type="button" data-view="${esc(p.id)}" aria-label="Ver ${esc(p.name)} en el visor">
          <span class="drop__thumb">${thumb(p)}</span>
          <span class="drop__piece-n mono">nº ${esc(entryNo(p))}</span>
          <span class="drop__piece-name">${esc(p.name)}</span>
          <span class="drop__piece-price mono">${money(p.priceCents)}</span>
        </button>
      </li>`).join('');
    return `
      <li class="drop" id="${esc(d.code)}">
        <p class="drop__head mono"><span>Drop #${pad(d.number, 3)} · ${pad(d.items.length)} piezas</span><span>cierra en <b data-ends="${esc(d.endsAt)}">${countdown(d.endsAt)}</b></span></p>
        <h3 class="drop__title">${esc(d.title)}</h3>
        ${d.specs ? `<p class="drop__specs">${esc(d.specs)}</p>` : ''}
        <ol class="drop__pieces" role="list">${pieces}</ol>
        <div class="drop__foot">
          <div class="drop__deal">
            <p class="drop__price"><s class="mono">${money(d.regularCents)}</s> <b>${money(d.priceCents)}</b></p>
            ${save ? `<p class="drop__save mono">−${save.pct}% · ahorras ${money(save.cents)}</p>` : ''}
            ${dropPerk(d) ? `<p class="drop__perk mono">${dropPerk(d)}</p>` : ''}
          </div>
          <div class="drop__stock${left ? '' : ' is-out'}">
            <p class="drop__left mono"><b>${num(left)}</b> ${left === 1 ? 'drop disponible' : 'drops disponibles'}</p>
          </div>
          <button class="buy drop__buy${out ? ' is-out' : ''}" type="button" data-add-drop="${esc(d.code)}"${disabled ? ' disabled' : ''}>${label}</button>
        </div>
      </li>`;
  }

  // Pinta la sección Drops.
  function renderDrops() {
    const { drops } = state;
    dropPage = Math.min(dropPage, dropPages());
    const start = (dropPage - 1) * DROPS_PER_PAGE;
    dropsList.innerHTML = drops.slice(start, start + DROPS_PER_PAGE).map(dropCard).join('');
    paintPager(dropsPager, dropPage, dropPages());
    dropsList.setAttribute('aria-busy', 'false');
    dropsStatus.hidden = drops.length > 0;
    delete dropsStatus.dataset.state;
    if (!drops.length) dropsStatus.innerHTML = `&gt; ${esc(noDropText())} <a class="link" href="#correo">Avísame por correo →</a>`;
  }

  // Actualiza todo lo que depende de los drops: su sección, las etiquetas del índice y la ficha abierta.
  function renderDropsUI() {
    renderDrops();
    if (listEl.getAttribute('aria-busy') === 'false') renderList();
    const current = findProduct(state.selectedId);
    if (current) renderViewer(current);
  }

  // Carga los drops desde la API.
  async function loadDrops() {
    try {
      ({ drops: state.drops } = await api<DropsResponse>('/api/drops'));
      state.dropsLoaded = true;
      renderDropsUI();
    } catch (err) {
      dropsList.setAttribute('aria-busy', 'false');
      dropsStatus.hidden = false;
      dropsStatus.dataset.state = 'error';
      dropsStatus.innerHTML = `&gt; error: ${esc((err as Error).message)}<button class="btn" type="button" data-retry-drops>Reintentar</button>`;
    }
  }
  dropsStatus.addEventListener('click', (e) => {
    if (!(e.target as HTMLElement).closest<HTMLElement>('[data-retry-drops]')) return;
    delete dropsStatus.dataset.state;
    dropsStatus.innerHTML = '&gt; buscando drops activos<span class="cursor" aria-hidden="true"></span>';
    dropsList.setAttribute('aria-busy', 'true');
    loadDrops();
  });

  // Cuenta regresiva de cada drop; al llegar a cero deja de venderse.
  function tickCountdown() {
    let closed = false;
    $$('[data-ends]').forEach((el) => {
      const text = countdown(el.dataset.ends!);
      if (text === 'cerrado' && el.textContent !== 'cerrado') closed = true;
      el.textContent = text;
    });
    if (closed) renderDropsUI();
  }
  setInterval(tickCountdown, 1000);

  dropsList.addEventListener('click', (e) => {
    const piece = (e.target as HTMLElement).closest<HTMLElement>('[data-view]');
    if (piece) select(piece.dataset.view!, { open: true });
  });
  dropsPager.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-page]');
    if (!btn || btn.disabled) return;
    dropPage = Number(btn.dataset.page);
    renderDrops();
    goTo('#drops');
    $('#drops-title').focus({ preventScroll: true });
  });
  // Lleva a un drop en la sección Drops.
  function showDrop(code: string) {
    const i = state.drops.findIndex((d) => d.code === code);
    if (i < 0) return goTo('#drops');
    const page = Math.floor(i / DROPS_PER_PAGE) + 1;
    if (page !== dropPage) {
      dropPage = page;
      renderDrops();
    }
    const card = document.getElementById(code)!;
    card.scrollIntoView({ behavior: reduceMotion.matches ? 'auto' : 'smooth', block: 'start' });
    card.classList.remove('is-found');
    requestAnimationFrame(() => card.classList.add('is-found'));
    return null;
  }
  // Desde la ficha, el enlace a un drop cierra la hoja en el celular.
  viewer.addEventListener('click', (e) => {
    const link = (e.target as HTMLElement).closest<HTMLElement>('[data-goto-drop]');
    if (!link) return;
    closeSheet();
    showDrop(link.dataset.gotoDrop!);
  });

  // Carrito.
  const cartEl = $('#cart');
  const cartList = $('#cart-list');
  const cartSubtotal = $('#cart-subtotal');
  const cartBtn = $('.bar__cart');
  let cartOpener: HTMLElement | null = null;

  // Aviso de piezas que salieron del carrito porque ya no existen.
  const removedNote = (n: number) => (n === 1
    ? 'Una pieza de tu carrito ya no está en el archivo: la quitamos.'
    : `${n} piezas de tu carrito ya no están en el archivo: las quitamos.`);

  // Guarda el carrito que devolvió la API y actualiza el contador.
  function applyCart(cart: Cart) {
    if (cart.removed) notify(removedNote(cart.removed), { tag: 'retiradas' });
    state.owned = new Set(cart.items.flatMap((i) => (i.drop ? (i.closed ? [] : i.includes!.map((x) => x.id)) : [i.id])));
    state.slots = cart.items.length;
    $$('[data-cart-count]').forEach((el) => { el.textContent = String(cart.count); });
    cartBtn.setAttribute('aria-label', `Carrito, ${cart.count} ${cart.count === 1 ? 'pieza' : 'piezas'}`);
    $('#cart-slots').textContent = `${pad(state.slots)}/${MAX_SLOTS}`;
    $$('.row').forEach((row) => row.classList.toggle('is-owned', state.owned.has(row.dataset.id!)));
    const pay = $('#cart-pay');
    pay.setAttribute('aria-disabled', String(!cart.count));
    if (cart.count) pay.removeAttribute('tabindex');
    else pay.setAttribute('tabindex', '-1');
    state.cart = cart;
    paintCartPerk();
    updateRegistry();
  }

  // Bajo el subtotal: qué hace tu nivel al pagar.
  function paintCartPerk() {
    const el = $('#cart-perk');
    const pay = $<HTMLAnchorElement>('#cart-pay');
    const signedIn = Boolean(progress.currentUser());
    pay.href = signedIn ? '/pago' : '/cuenta?next=pago#entrar';
    $('[data-pay-in]', pay).hidden = !signedIn;
    $('[data-pay-out]', pay).hidden = signedIn;
    if (!state.cart?.count) {
      el.hidden = true;
      return;
    }
    const perks = progress.perks();
    const parts = [
      perks.productPct ? `−${perks.productPct}% en piezas` : '',
      perks.dropPct ? `−${perks.dropPct}% en drops` : '',
      perks.freeShippingFrom ? `envío gratis desde ${money(perks.freeShippingFrom)}` : '',
    ].filter(Boolean);
    if (!progress.currentUser()) {
      el.innerHTML = 'Para pagar necesitas tu credencial (y pagas según tu nivel: Adepto −5% en piezas, Leyenda −10% en drops). <a class="link" href="/cuenta?next=pago#registro">Crear credencial</a>';
    } else if (parts.length) {
      el.textContent = `Lv ${pad(progress.stats().level)} · ${levelNow()}: ${parts.join(' · ')} al pagar.`;
    } else {
      el.textContent = 'Completa los 12 logros del archivo (Adepto) y paga 5% menos en las piezas.';
    }
    el.hidden = false;
  }

  // Pinta las líneas del carrito.
  function renderCart(cart: Cart) {
    cartList.innerHTML = cart.items.length
      ? cart.items.map((i) => {
        const out = i.out === 'agotado' ? 'agotado' : i.out ? 'no disponible' : '';
        const cls = [i.drop && 'cart__drop', i.closed && 'is-closed', out && 'is-out'].filter(Boolean).join(' ');
        const controls = i.closed || out ? '' : `
          <button type="button" data-step="-1" aria-label="Una unidad menos de ${esc(i.name)}"${i.qty <= 1 ? ' disabled' : ''}>−</button>
          <b class="mono" aria-label="${i.qty} ${i.qty === 1 ? 'unidad' : 'unidades'}">${i.qty}</b>
          <button type="button" data-step="1" aria-label="Una unidad más de ${esc(i.name)}"${i.qty >= MAX_QTY ? ' disabled' : ''}>+</button>`;
        return `
          <li${cls ? ` class="${cls}"` : ''} data-kind="${i.drop ? 'drop' : 'product'}" data-id="${esc(i.drop ?? i.id)}" data-size="${esc(i.size ?? '')}" data-qty="${i.qty}">
            ${progress.lineThumb(i)}
            <span class="cart__item-name">${esc(i.name)}</span>
            <span class="cart__item-total mono">${i.closed ? 'drop cerrado' : out || money(i.qty * i.priceCents)}</span>
            <span class="cart__item-meta mono">${i.qty} × ${money(i.priceCents)}${i.drop ? ` · ${esc(i.includes!.map((x) => x.name).join(' + '))}` : ''}</span>
            <span class="cart__qty">${controls}<button class="link mono" type="button" data-remove aria-label="Quitar ${esc(i.name)} del carrito">Quitar</button></span>
          </li>`;
      }).join('')
      : `<li class="cart__empty mono">${esc(copy('inventario.empty', 'Carrito vacío. Ve a lootear al índice.'))}</li>`;
    cartSubtotal.textContent = money(cart.subtotalCents);
  }

  // Botones −, + y Quitar: el servidor fija las unidades.
  cartList.addEventListener('click', async (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-step], [data-remove]');
    const li = btn?.closest<HTMLElement>('li[data-id]');
    if (!btn || !li || btn.disabled) return;
    const qty = btn.hasAttribute('data-remove') ? 0 : Number(li.dataset.qty) + Number(btn.dataset.step);
    const isDrop = li.dataset.kind === 'drop';
    const name = $('.cart__item-name', li).textContent;
    li.setAttribute('aria-busy', 'true');
    $$<HTMLButtonElement>('button', li).forEach((b) => { b.disabled = true; });
    try {
      const body = isDrop ? { dropCode: li.dataset.id, qty } : { productId: li.dataset.id, qty, ...(li.dataset.size ? { size: li.dataset.size } : {}) };
      const { cart } = await api<CartResponse>('/api/cart', { method: 'PATCH', body });
      applyCart(cart);
      renderCart(cart);
      if (!isDrop) {
        const current = findProduct(state.selectedId);
        if (current) renderBuy(current);
      }
      if (!qty) notify(`${name} salió del carrito.`, { tag: 'baja' });
      const again = $<HTMLButtonElement>(`li[data-id="${CSS.escape(li.dataset.id!)}"][data-size="${CSS.escape(li.dataset.size!)}"] [data-step="${btn.dataset.step}"]`, cartList);
      (again && !again.disabled ? again : $('.cart__close')).focus();
    } catch (err) {
      notify((err as Error).message, { tone: 'error' });
      const cart = await loadCart();
      if (cart) renderCart(cart);
    }
  });

  // Carga el carrito desde la API.
  async function loadCart() {
    try {
      const cart = await api<Cart>('/api/cart');
      applyCart(cart);
      return cart;
    } catch {
      return null;
    }
  }

  // Quien cerró Wompi después de pagar vuelve aquí; si su pago se aprobó, se le lleva al recibo.
  async function resumePayment() {
    const last = PREVIEW ? null : progress.lastPayment();
    if (!last) return;
    try {
      const { order } = await api<OrderStatusResponse>(`/api/checkout/status?${last.path.split('?')[1]}`);
      if (order.status === 'approved') window.location.replace(last.path);
      else if (order.status !== 'pending') progress.forgetPayment(order.reference);
    } catch {
    }
  }

  // Abre el panel del carrito.
  async function openCart() {
    cartOpener = openerFor(cartBtn);
    cartList.innerHTML = '<li class="cart__empty mono">&gt; abriendo tu carrito<span class="cursor" aria-hidden="true"></span></li>';
    cartEl.hidden = false;
    document.body.classList.add('is-locked');
    openLayer(cartEl);
    if (!PREVIEW) $('.cart__close').focus();
    const cart = await loadCart();
    if (cart) renderCart(cart);
    else cartList.innerHTML = '<li class="cart__empty mono">No pudimos abrir tu carrito. Intenta de nuevo.</li>';
  }
  // Cierra el panel del carrito y devuelve el foco.
  function closeCart() {
    if (cartEl.hidden) return;
    cartEl.hidden = true;
    if (!viewer.classList.contains('is-open')) document.body.classList.remove('is-locked');
    closeLayer(cartEl);
    if (cartOpener?.isConnected && !PREVIEW) cartOpener.focus();
  }
  cartBtn.addEventListener('click', openCart);
  cartEl.addEventListener('click', (e) => { if ((e.target as HTMLElement).closest<HTMLElement>('[data-close-cart]')) closeCart(); });

  document.addEventListener('click', async (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-add], [data-add-drop]');
    if (!btn || btn.disabled || btn.getAttribute('aria-busy') === 'true') return;
    const dropCode = btn.dataset.addDrop;

    btn.setAttribute('aria-busy', 'true');
    btn.disabled = true;
    try {
      const body = dropCode ? { dropCode } : { productId: btn.dataset.add, ...(btn.dataset.size ? { size: btn.dataset.size } : {}) };
      const { cart, added } = await api<CartResponse>('/api/cart', { method: 'POST', body });
      applyCart(cart);
      notify(`${added!.name} → carrito · slot ${pad(cart.items.length)}/${MAX_SLOTS}`, { tag: `+${added!.qty}` });
      unlock('primer-botin');
    } catch (err) {
      notify((err as Error).message, { tone: 'error' });
    } finally {
      btn.removeAttribute('aria-busy');
      btn.disabled = false;
      if (dropCode) renderDropsUI();
      else {
        const current = findProduct(state.selectedId);
        if (current) renderBuy(current);
      }
    }
  });


  // Menú del celular.
  const menu = $('#menu');
  const menuBtn = $('.bar__menu');
  const setMenu = (open: boolean, restoreFocus = true) => {
    menu.hidden = !open;
    menuBtn.setAttribute('aria-expanded', String(open));
    menuBtn.textContent = open ? 'Cerrar' : 'Menú';
    document.body.classList.toggle('is-locked', open);
    if (open) openLayer(menu, $('.bar'));
    else closeLayer(menu);
    if (open) menu.querySelector('a')!.focus();
    else if (restoreFocus) menuBtn.focus();
  };
  menuBtn.addEventListener('click', () => setMenu(menu.hidden as boolean));
  $('.menu__close').addEventListener('click', () => setMenu(false));
  menu.addEventListener('click', (e) => { if ((e.target as HTMLElement).closest<HTMLElement>('a')) setMenu(false, false); });

  // Modo arcade: cambia la apariencia de toda la tienda.
  function setArcade(on: boolean) {
    document.documentElement.classList.toggle('is-arcade', on);
    return on;
  }

  // Terminal de comandos (Ctrl/⌘ K o «:»).
  const termInput = $<HTMLInputElement>('#term-input');
  const termList = $('#term-list');
  const termOut = $('#term-out');
  let termOpener: HTMLElement | null = null;
  let termMatches: Command[] = [];
  let termIndex = 0;

  // Busca una pieza por número de entrada o por nombre.
  const findPiece = (q: string) => {
    const needle = fold(q.trim());
    const pool = [...state.products, ...state.known.values()];
    return pool.find((p) => entryNo(p) === needle || fold(p.sku) === needle)
      ?? pool.find((p) => fold(p.name).includes(needle));
  };

  const SECTIONS = [
    ['indice', 'Ir al índice de piezas'], ['drops', 'Ir a los drops: bundles más baratos juntos'], ['niveles', 'Ir a los niveles de la credencial'],
    ['encargos', 'Ir a encargos: pide una pieza que no está'], ['visita', 'Ir a Visítanos: la tienda en el mapa'],
    ['correo', 'Ir al correo: avisos de cada drop'], ['arcade', 'Ir al arcade: la moneda del día'],
  ];
  // Dice si la credencial es de la curaduría.
  const termCurator = () => (progress.currentUser() ?? state.user)?.role === 'admin';
  // Comandos de la terminal; los ejemplos salen de las zonas y piezas reales.
  const COMMANDS: Command[] = [
    ...SECTIONS.map(([s, desc]) => ({ cmd: `ir ${s}`, desc, run: () => goTo(`#${s}`) })),
    {
      cmd: 'zona', arg: '<nombre>', desc: () => `Filtrar el índice por zona · ej. zona ${state.site && zoneList[0] ? fold(zoneList[0].label) : 'todo'}`,
      run: (q) => {
        const needle = fold(q.trim());
        const key = needle === 'todo' ? 'todo'
          : (zoneList.find((z) => z.key === needle || fold(z.label) === needle) ?? zoneList.find((z) => fold(z.label).startsWith(needle)))?.key;
        if (!key) return { keep: true, error: `no hay ninguna zona «${q}». Zonas: ${zoneList.map((z) => z.label).join(', ')}.` };
        setZone(key);
        goTo('#indice');
        return null;
      },
    },
    {
      cmd: 'buscar', arg: '<texto>', desc: 'Buscar piezas por nombre o SKU en todo el índice',
      run: (q) => { search.value = q; state.query = q; loadCatalog(currentZone()); goTo('#indice'); },
    },
    {
      cmd: 'ver', arg: '<nº o nombre>', desc: () => `Abrir una pieza en el visor · ej. ver ${state.products[0] ? entryNo(state.products[0]) : 'camiseta'}`,
      run: (q) => {
        const p = findPiece(q);
        if (p) {
          select(p.id, { open: true });
          if (desktop.matches) goTo('#indice');
          return null;
        }
        api<CatalogResponse>(`/api/catalog?limit=1&q=${encodeURIComponent(q)}`)
          .then(({ products: [found] }) => {
            if (!found) {
              notify(`No hay ninguna entrada que coincida con «${q}».`, { tone: 'error' });
              return;
            }
            state.known.set(found.id, found);
            select(found.id, { open: true });
          })
          .catch((err) => notify(err.message, { tone: 'error' }));
        return null;
      },
    },
    {
      cmd: 'azar', desc: 'Tirar 1d20 y abrir una pieza al azar',
      run: () => {
        if (!state.products.length) return { keep: true, error: 'el índice aún no carga.' };
        const roll = 1 + Math.floor(Math.random() * 20);
        const p = state.products[Math.floor(Math.random() * state.products.length)];
        select(p.id, { open: true });
        if (desktop.matches) goTo('#indice');
        const extra = roll === 20 ? ' · ¡crítico!' : roll === 1 ? ' · pifia' : '';
        notify(`1d20 → ${roll}${extra} · ${p.name}`, { tag: 'd20' });
        return null;
      },
    },
    { cmd: 'carrito', desc: 'Abrir tu carrito', run: () => { openCart(); } },
    { cmd: 'cuenta', desc: 'Tu credencial de jugador: entrar, registrarte o verla', run: () => { window.location.href = '/cuenta'; } },
    { cmd: 'pedidos', desc: 'Ver tus pedidos y cómo va cada envío', run: () => { window.location.href = '/cuenta#pedidos'; } },
    { cmd: 'curaduria', desc: 'Abrir el panel de la curaduría', admin: true, run: () => { window.location.href = '/admin'; } },
    {
      cmd: 'modo arcade', desc: 'Prender o apagar el modo arcade: scanlines y tipografía de 8 bits',
      run: () => notify(setArcade(!document.documentElement.classList.contains('is-arcade')) ? 'Modo arcade prendido: scanlines y 8 bits.' : 'Modo arcade apagado.', { tag: 'crt' }),
    },
    {
      cmd: 'ayuda', desc: 'Ver todos los comandos',
      run: () => { termInput.value = ''; renderTerm(); return { keep: true, out: `${available().length} comandos · ↑ ↓ elegir · Tab completar · Enter ejecutar.` }; },
    },
  ];
  // Los comandos de la curaduría solo se ven con una credencial de la curaduría.
  const available = () => COMMANDS.filter((c) => !c.admin || termCurator());
  const descOf = (c: Command) => (typeof c.desc === 'function' ? c.desc() : c.desc);

  // Comandos que coinciden con lo escrito.
  function matchCommands(value: string) {
    const v = fold(value.trim());
    if (!v) return available();
    const head = v.split(' ')[0];
    return available().filter((c) => {
      const cmd = fold(c.cmd);
      return cmd.startsWith(v) || (c.arg && v.startsWith(`${cmd} `)) || cmd.includes(v) || (head.length > 1 && cmd.startsWith(head));
    });
  }

  // Pinta las sugerencias de la terminal.
  function renderTerm() {
    termMatches = matchCommands(termInput.value);
    termIndex = Math.min(termIndex, Math.max(0, termMatches.length - 1));
    termList.innerHTML = termMatches.map((c, i) => `
      <li id="term-opt-${i}" role="option" aria-selected="${i === termIndex}" data-i="${i}">
        <span>${esc(c.cmd)}${c.arg ? ` <span class="muted">${esc(c.arg)}</span>` : ''}</span><span>${esc(descOf(c))}</span>
      </li>`).join('');
    termInput.setAttribute('aria-activedescendant', termMatches.length ? `term-opt-${termIndex}` : '');
    termList.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }

  // Escribe una línea en la terminal.
  function termPrint(text: string, isError = false) {
    termOut.textContent = text ? `> ${text}` : '';
    if (isError) termOut.dataset.state = 'error';
    else delete termOut.dataset.state;
  }

  // Ejecuta un comando escrito.
  function execute(value: string) {
    const raw = value.trim();
    const v = fold(raw);
    const withArg = available().find((c) => c.arg && v.startsWith(`${fold(c.cmd)} `) && raw.length > c.cmd.length + 1);
    const exact = available().find((c) => fold(c.cmd) === v);
    let command = withArg ?? exact;
    let arg = withArg ? raw.slice(withArg.cmd.length + 1).trim() : '';

    if (!command) {
      const picked = termMatches[termIndex];
      if (!picked || !raw) {
        termPrint(raw ? `comando no encontrado: "${raw}". escribe ayuda.` : 'escribe un comando o elige uno de la lista.', true);
        return;
      }
      command = picked;
      arg = '';
    }
    if (command.arg && !arg) {
      termInput.value = `${command.cmd} `;
      renderTerm();
      termPrint(`${command.cmd} necesita ${command.arg}.`);
      return;
    }

    const result = command.run(arg) as CommandResult | null | undefined;
    unlock('hola-terminal');
    if (result?.keep) {
      termPrint(result.error ?? result.out ?? '', Boolean(result.error));
      if (!result.error) termInput.select();
      return;
    }
    closeTerm(false);
  }

  // Abre la terminal.
  function openTerm() {
    if (!term.hidden) return;
    termOpener = document.activeElement as HTMLElement | null;
    if (!menu.hidden) setMenu(false, false);
    term.hidden = false;
    document.body.classList.add('is-locked');
    openLayer(term);
    termInput.value = '';
    termIndex = 0;
    termPrint('');
    renderTerm();
    termInput.focus();
  }
  // Cierra la terminal.
  function closeTerm(restoreFocus = true) {
    if (term.hidden) return;
    term.hidden = true;
    if (cartEl.hidden && !viewer.classList.contains('is-open')) document.body.classList.remove('is-locked');
    closeLayer(term);
    if (restoreFocus && termOpener?.isConnected) termOpener.focus();
  }

  $$('[data-open-term]').forEach((b) => b.addEventListener('click', openTerm));
  term.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest<HTMLElement>('[data-close-term]')) closeTerm();
    const opt = (e.target as HTMLElement).closest<HTMLElement>('[role="option"]');
    if (opt) {
      termIndex = Number(opt.dataset.i);
      const c = termMatches[termIndex];
      if (c?.arg) {
        termInput.value = `${c.cmd} `;
        renderTerm();
        termInput.focus();
      } else if (c) {
        execute(c.cmd);
      }
    }
  });
  termInput.addEventListener('input', () => {
    termIndex = 0;
    termPrint('');
    renderTerm();
  });
  termInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!termMatches.length) return;
      termIndex = (termIndex + (e.key === 'ArrowDown' ? 1 : -1) + termMatches.length) % termMatches.length;
      renderTerm();
    } else if (e.key === 'Tab' && termMatches[termIndex]) {
      e.preventDefault();
      const c = termMatches[termIndex];
      termInput.value = c.arg ? `${c.cmd} ` : c.cmd;
      renderTerm();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      execute(termInput.value);
    }
  });

  // Código Konami: ↑ ↑ ↓ ↓ ← → ← → B A.
  const KONAMI = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a'];
  let konamiPos = 0;
  // Revisa si se completó el código Konami.
  function konami() {
    setArcade(true);
    renderSecret();
    if (desktop.matches) window.scrollTo({ top: 0, behavior: reduceMotion.matches ? 'auto' : 'smooth' });
    notify('↑↑↓↓←→←→BA · modo arcade', { tag: '1up' });
    unlock('viejo-truco');
  }

  // Arcade: Breakout, Snake y Pac-Man con una moneda al día; el XP usa los mismos números que el servidor.
  (() => {
    const canvas = $<HTMLCanvasElement>('#arcade-canvas');
    if (!canvas) return;
    const screen = canvas.getContext('2d')!;
    const W = 192;
    const H = 126;
    const buffer = document.createElement('canvas');
    buffer.width = W;
    buffer.height = H;
    const ctx = buffer.getContext('2d')!;
    const cab = $('#cab');
    const screenEl = $('.cab__screen', cab);
    const msg = $('#arcade-msg');
    const coinBtn = $<HTMLButtonElement>('#arcade-coin');
    const coinLabel = $('#arcade-coin-label');
    const note = $('#arcade-note');
    const pickEl = $('#arcade-games');
    const rulesEl = $('#arcade-rules');
    const LOCAL_KEY = 'dz.arcade';
    const GAME_KEY = 'dz.arcade.game';
    const DIRS: Record<Dir, Point> = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };
    const rand = (n: number) => Math.floor(Math.random() * n);
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
    // Paleta de colores del juego según las zonas.
    function palette() {
      const colors = zoneList.map((z) => z.color).filter((c) => HEX_RE.test(c ?? ''));
      return colors.length ? colors : ['#3db8f5', '#ff5c9d', '#ffb238', '#a78bfa', '#4ade80'];
    }
    // Pinta un rectángulo de píxeles.
    function px(x: number, y: number, w: number, h: number, color: string) {
      ctx.fillStyle = color;
      ctx.fillRect(Math.round(x), Math.round(y), w, h);
    }
    // Pinta un sprite de pixel art, con giro o volteo.
    function sprite(rows: string[], x: number, y: number, colors: Record<string, string>, { flip = false, turn = 0 } = {}) {
      const n = rows.length;
      const m = rows[0].length;
      const ox = Math.round(x);
      const oy = Math.round(y);
      for (let r = 0; r < n; r += 1) {
        for (let c = 0; c < m; c += 1) {
          const color = colors[rows[r][c]];
          if (!color) continue;
          let cx = flip ? m - 1 - c : c;
          let cy = r;
          if (turn === 1) [cx, cy] = [n - 1 - cy, cx];
          else if (turn === 3) [cx, cy] = [cy, m - 1 - cx];
          ctx.fillStyle = color;
          ctx.fillRect(ox + cx, oy + cy, 1, 1);
        }
      }
    }

    // Breakout: rompe los ladrillos con la bola.
    function breakout() {
      const COLS = 8;
      const ROWS = 5;
      const BRICK = { w: 20, h: 6, gap: 2, side: 9, top: 10 };
      const PAD = { w: 28, h: 3, y: H - 10 };
      const BALL = 3;
      const SPEED = { ball: 100, max: 180, paddle: 168 };
      const keys = { left: false, right: false };
      let bricks: Brick[] = [];
      let paddle = W / 2;
      let ball: Point & { vx: number; vy: number } = null!;
      const g = { score: 0, total: COLS * ROWS, aim: true } as Game;
      const stick = () => { ball = { x: paddle, y: PAD.y - BALL / 2 - 0.5, vx: 0, vy: 0 }; };

      g.reset = () => {
        const colors = palette();
        bricks = [];
        for (let r = 0; r < ROWS; r += 1) {
          for (let c = 0; c < COLS; c += 1) {
            bricks.push({ x: BRICK.side + c * (BRICK.w + BRICK.gap), y: BRICK.top + r * (BRICK.h + BRICK.gap), w: BRICK.w, h: BRICK.h, alive: true, color: colors[r % colors.length] });
          }
        }
        g.score = 0;
        paddle = W / 2;
        stick();
      };
      g.respawn = stick;
      g.launch = () => {
        const angle = (Math.random() - 0.5) * (Math.PI / 3);
        ball.vx = SPEED.ball * Math.sin(angle);
        ball.vy = -SPEED.ball * Math.cos(angle);
      };
      g.key = (k, down) => { if (k === 'left' || k === 'right') keys[k] = down; };
      g.release = () => { keys.left = false; keys.right = false; };
      g.pointer = (x) => { paddle = x; };

      function step(h: number) {
        const r = BALL / 2;
        ball.x += ball.vx * h;
        ball.y += ball.vy * h;
        if (ball.x < r) { ball.x = r; ball.vx = Math.abs(ball.vx); }
        else if (ball.x > W - r) { ball.x = W - r; ball.vx = -Math.abs(ball.vx); }
        if (ball.y < r) { ball.y = r; ball.vy = Math.abs(ball.vy); }
        if (ball.vy > 0 && ball.y + r >= PAD.y && ball.y - r <= PAD.y + PAD.h && Math.abs(ball.x - paddle) <= PAD.w / 2 + r) {
          const hit = clamp((ball.x - paddle) / (PAD.w / 2), -1, 1);
          const speed = Math.hypot(ball.vx, ball.vy);
          ball.vx = speed * Math.sin(hit * (Math.PI / 3));
          ball.vy = -speed * Math.cos(hit * (Math.PI / 3));
          ball.y = PAD.y - r;
        }
        for (const b of bricks) {
          if (!b.alive || ball.x + r < b.x || ball.x - r > b.x + b.w || ball.y + r < b.y || ball.y - r > b.y + b.h) continue;
          b.alive = false;
          g.score += 1;
          const dx = Math.min(ball.x + r - b.x, b.x + b.w - (ball.x - r));
          const dy = Math.min(ball.y + r - b.y, b.y + b.h - (ball.y - r));
          if (dx < dy) ball.vx = -ball.vx;
          else ball.vy = -ball.vy;
          const speed = Math.hypot(ball.vx, ball.vy);
          const faster = Math.min(SPEED.max, speed * 1.025) / speed;
          ball.vx *= faster;
          ball.vy *= faster;
          return g.score === g.total ? 'cleared' : null;
        }
        return ball.y - r > H ? 'died' : null;
      }

      g.update = (dt, ready) => {
        const dir = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
        if (dir) paddle += dir * SPEED.paddle * dt;
        paddle = clamp(paddle, PAD.w / 2, W - PAD.w / 2);
        if (ready) {
          ball.x = paddle;
          return null;
        }
        const steps = Math.max(1, Math.ceil(Math.hypot(ball.vx, ball.vy) * dt));
        for (let i = 0; i < steps; i += 1) {
          const result = step(dt / steps);
          if (result) return result;
        }
        return null;
      };

      g.draw = (mode) => {
        bricks.forEach((b) => {
          if (!b.alive) return;
          px(b.x, b.y, b.w, b.h, b.color);
          px(b.x, b.y, b.w, 1, 'rgba(255, 255, 255, .4)');
          px(b.x, b.y + b.h - 1, b.w, 1, 'rgba(0, 0, 0, .35)');
        });
        if (mode === 'idle') return;
        const left = paddle - PAD.w / 2;
        px(left, PAD.y, PAD.w, PAD.h, '#ededeb');
        px(left, PAD.y + PAD.h - 1, PAD.w, 1, '#2e9bda');
        if (mode !== 'over') {
          px(ball.x - 1.5, ball.y - 0.5, 3, 1, '#ffffff');
          px(ball.x - 0.5, ball.y - 1.5, 1, 3, '#ffffff');
        }
      };
      return g;
    }
    const APPLE = [
      '...s..',
      '.aaaa.',
      'ahaaaa',
      'aaaaaa',
      'aaaaaa',
      '.aaaa.',
    ];
    // Snake: come y crece sin chocar.
    function snake() {
      const C = 6;
      const COLS = W / C;
      const ROWS = H / C;
      let body: Point[] = [];
      let dir = DIRS.right;
      let queue: Point[] = [];
      let apple: Point | null = null;
      let timer = 0;
      let colors = palette();
      const g = { score: 0, total: 0, steer: true } as Game;

      function place() {
        const taken = new Set(body.map((s) => `${s.x},${s.y}`));
        const free: Point[] = [];
        for (let y = 0; y < ROWS; y += 1) {
          for (let x = 0; x < COLS; x += 1) if (!taken.has(`${x},${y}`)) free.push({ x, y });
        }
        return free.length ? free[rand(free.length)] : null;
      }
      g.reset = () => {
        body = [{ x: 9, y: 10 }, { x: 8, y: 10 }, { x: 7, y: 10 }, { x: 6, y: 10 }];
        dir = DIRS.right;
        queue = [];
        timer = 0;
        g.score = 0;
        colors = palette();
        apple = place();
      };
      g.respawn = g.reset;
      g.key = (k, down) => {
        const d = DIRS[k];
        if (!down || !d || queue.length > 2) return;
        const prev = queue[queue.length - 1] ?? dir;
        if (d === prev || (d.x === -prev.x && d.y === -prev.y)) return;
        queue.push(d);
      };
      g.update = (dt, ready) => {
        if (ready) return null;
        timer += dt;
        const every = Math.max(0.07, 0.14 - g.score * 0.002);
        while (timer >= every) {
          timer -= every;
          if (queue.length) dir = queue.shift()!;
          const head = { x: body[0].x + dir.x, y: body[0].y + dir.y };
          if (head.x < 0 || head.y < 0 || head.x >= COLS || head.y >= ROWS) return 'over';
          const eats = apple && head.x === apple.x && head.y === apple.y;
          const solid = eats ? body : body.slice(0, -1);
          if (solid.some((s) => s.x === head.x && s.y === head.y)) return 'over';
          body.unshift(head);
          if (eats) {
            g.score += 1;
            apple = place();
            if (!apple) return 'cleared';
          } else body.pop();
        }
        return null;
      };
      g.draw = () => {
        if (apple) sprite(APPLE, apple.x * C, apple.y * C, { a: colors[g.score % colors.length], h: '#ffffff', s: '#4ade80' });
        body.forEach((s, i) => px(s.x * C, s.y * C, C - 1, C - 1, i === 0 ? '#86efac' : i % 2 ? '#22c55e' : '#16a34a'));
        const hx = body[0].x * C;
        const hy = body[0].y * C;
        const ex = dir.x > 0 ? [3, 3] : dir.x < 0 ? [1, 1] : [1, 3];
        const ey = dir.y > 0 ? [3, 3] : dir.y < 0 ? [1, 1] : [1, 3];
        px(hx + ex[0], hy + ey[0], 1, 1, '#000000');
        px(hx + ex[1], hy + ey[1], 1, 1, '#000000');
      };
      return g;
    }
    const MAZE = [
      '############################',
      '#............##............#',
      '#.####.#####.##.#####.####.#',
      '#o####.#####.##.#####.####o#',
      '#..........................#',
      '#.####.##.########.##.####.#',
      '#......##....##....##......#',
      '######.#####.##.#####.######',
      '######.##..........##.######',
      '######.##.###--###.##.######',
      '..........#GGGGGG#..........',
      '######.##.########.##.######',
      '######.##....P.....##.######',
      '######.##.########.##.######',
      '#............##............#',
      '#.####.#####.##.#####.####.#',
      '#o..##................##..o#',
      '###.##.##.########.##.##.###',
      '#......##....##....##......#',
      '#..........................#',
      '############################',
    ];
    const PAC = [
      ['..###..', '.#####.', '#######', '#######', '#######', '.#####.', '..###..'],
      ['..###..', '.#####.', '#####..', '####...', '#####..', '.#####.', '..###..'],
      ['..###..', '.####..', '####...', '###....', '####...', '.####..', '..###..'],
    ];
    const GHOST = [
      ['..###..', '.#####.', '#ww#ww#', '#ww#ww#', '#######', '#######', '#.#.#.#'],
      ['..###..', '.#####.', '#ww#ww#', '#ww#ww#', '#######', '#######', '.#.#.#.'],
    ];
    const SCARED = [
      ['..###..', '.#####.', '#######', '#f###f#', '#######', '#f#f#f#', '#.#.#.#'],
      ['..###..', '.#####.', '#######', '#f###f#', '#######', '#f#f#f#', '.#.#.#.'],
    ];
    const WALL = '#2e9bda';
    // Pac-Man: come los puntos y esquiva a los fantasmas.
    function pacman() {
      const T = 6;
      const COLS = MAZE[0].length;
      const ROWS = MAZE.length;
      const OX = (W - COLS * T) / 2;
      const SPEED = { pac: 6, ghost: 5.1, scared: 3.2 };
      const REACH = 0.95;
      const CORNERS = [{ x: COLS - 2, y: 0 }, { x: 1, y: 0 }, { x: COLS - 2, y: ROWS }, { x: 1, y: ROWS }];
      const pal = palette();
      const ghostColors = [0, 1, 2, 3].map((i) => pal[i] ?? ['#ff5c5c', '#ff9de2', '#5bd3ff', '#ffb238'][i]);
      const g = { score: 0, total: 0, steer: true } as Game;
      let dots = new Map<string, 'dot' | 'power'>();
      let pac: Walker = null!;
      let ghosts: Ghost[] = [];
      let fright = 0;
      let clock = 0;
      let layer: HTMLCanvasElement | null = null;
      let start = { x: 13, y: 12 };
      MAZE.forEach((row, y) => { const x = row.indexOf('P'); if (x >= 0) start = { x, y }; });

      const wall = (x: number, y: number) => y < 0 || y >= ROWS || '#G-'.includes(MAZE[y][(x + COLS) % COLS]);
      const opposite = (a: Point | null, b: Point | null) => Boolean(a && b) && a!.x === -b!.x && a!.y === -b!.y;
      const spot = (e: Walker) => ({ x: e.x + (e.dir ? e.dir.x * e.prog : 0), y: e.y + (e.dir ? e.dir.y * e.prog : 0) });

      function paintLayer() {
        layer = document.createElement('canvas');
        layer.width = W;
        layer.height = H;
        const l = layer.getContext('2d')!;
        const solid = (x: number, y: number) => x >= 0 && x < COLS && y >= 0 && y < ROWS && MAZE[y][x] === '#';
        const open = (x: number, y: number) => x >= 0 && x < COLS && y >= 0 && y < ROWS && MAZE[y][x] !== '#';
        for (let y = 0; y < ROWS; y += 1) {
          for (let x = 0; x < COLS; x += 1) {
            const X = OX + x * T;
            const Y = y * T;
            if (MAZE[y][x] === '-') {
              l.fillStyle = '#ff9de2';
              l.fillRect(X, Y + 2, T, 1);
              continue;
            }
            if (!solid(x, y)) continue;
            l.fillStyle = WALL;
            const x0 = open(x - 1, y) ? X + 1 : X;
            const x1 = open(x + 1, y) ? X + T - 2 : X + T - 1;
            const y0 = open(x, y - 1) ? Y + 1 : Y;
            const y1 = open(x, y + 1) ? Y + T - 2 : Y + T - 1;
            if (open(x, y - 1)) l.fillRect(x0, Y + 1, x1 - x0 + 1, 1);
            if (open(x, y + 1)) l.fillRect(x0, Y + T - 2, x1 - x0 + 1, 1);
            if (open(x - 1, y)) l.fillRect(X + 1, y0, 1, y1 - y0 + 1);
            if (open(x + 1, y)) l.fillRect(X + T - 2, y0, 1, y1 - y0 + 1);
            if (!open(x, y - 1) && !open(x - 1, y) && open(x - 1, y - 1)) { l.fillRect(X, Y + 1, 2, 1); l.fillRect(X + 1, Y, 1, 1); }
            if (!open(x, y - 1) && !open(x + 1, y) && open(x + 1, y - 1)) { l.fillRect(X + T - 2, Y + 1, 2, 1); l.fillRect(X + T - 2, Y, 1, 1); }
            if (!open(x, y + 1) && !open(x - 1, y) && open(x - 1, y + 1)) { l.fillRect(X, Y + T - 2, 2, 1); l.fillRect(X + 1, Y + T - 1, 1, 1); }
            if (!open(x, y + 1) && !open(x + 1, y) && open(x + 1, y + 1)) { l.fillRect(X + T - 2, Y + T - 2, 2, 1); l.fillRect(X + T - 2, Y + T - 1, 1, 1); }
          }
        }
      }

      function spawn() {
        pac = { x: start.x, y: start.y, dir: null, next: DIRS.left, prog: 0 };
        ghosts = ghostColors.map((color, i) => ({ color, i, home: true, releaseAt: clock + 1 + i * 2.5, x: 12 + i, y: 10, dir: null, prog: 0, scared: false }));
        fright = 0;
      }
      g.reset = () => {
        dots = new Map();
        MAZE.forEach((row, y) => [...row].forEach((c, x) => {
          if (c === '.') dots.set(`${x},${y}`, 'dot');
          if (c === 'o') dots.set(`${x},${y}`, 'power');
        }));
        g.total = dots.size;
        g.score = 0;
        clock = 0;
        paintLayer();
        spawn();
      };
      g.respawn = spawn;

      function reverse(e: Walker) {
        if (!e.dir) return;
        if (e.prog > 0) {
          e.x = (e.x + e.dir.x + COLS) % COLS;
          e.y += e.dir.y;
          e.prog = 1 - e.prog;
        }
        e.dir = { x: -e.dir.x, y: -e.dir.y };
      }
      g.key = (k, down) => {
        const d = DIRS[k];
        if (!down || !d) return;
        pac.next = d;
        if (opposite(d, pac.dir)) reverse(pac);
      };
      function move<T extends Walker>(e: T, speed: number, dt: number, turn: (e: T) => void, arrive?: (e: T) => void) {
        if (!e.dir) {
          turn(e);
          if (!e.dir) return;
        }
        e.prog += speed * dt;
        while (e.prog >= 1) {
          e.prog -= 1;
          e.x = (e.x + e.dir.x + COLS) % COLS;
          e.y += e.dir.y;
          arrive?.(e);
          turn(e);
          if (!e.dir) {
            e.prog = 0;
            return;
          }
        }
      }
      function turnPac(e: Walker) {
        if (e.next && !wall(e.x + e.next.x, e.y + e.next.y)) e.dir = e.next;
        if (e.dir && wall(e.x + e.dir.x, e.y + e.dir.y)) e.dir = null;
      }
      function eat(e: Walker) {
        const s = spot(e);
        const key = `${(Math.round(s.x) + COLS) % COLS},${Math.round(s.y)}`;
        const kind = dots.get(key);
        if (!kind) return;
        dots.delete(key);
        g.score += 1;
        if (kind === 'power') {
          fright = 6;
          ghosts.forEach((gh) => {
            if (gh.home) return;
            gh.scared = true;
            reverse(gh);
          });
        }
      }
      function target(gh: Ghost): Point {
        if (clock % 22 < 6) return CORNERS[gh.i];
        const pd = pac.dir ?? { x: 0, y: 0 };
        if (gh.i === 0) return pac;
        if (gh.i === 1) return { x: pac.x + pd.x * 4, y: pac.y + pd.y * 4 };
        if (gh.i === 2) return { x: pac.x * 2 - ghosts[0].x, y: pac.y * 2 - ghosts[0].y };
        return (gh.x - pac.x) ** 2 + (gh.y - pac.y) ** 2 > 64 ? pac : CORNERS[3];
      }
      function turnGhost(gh: Ghost) {
        const ways = Object.values(DIRS).filter((d) => !wall(gh.x + d.x, gh.y + d.y));
        const ahead = ways.filter((d) => !opposite(d, gh.dir));
        const pool = ahead.length ? ahead : ways;
        if (gh.scared) {
          gh.dir = pool[rand(pool.length)] ?? null;
          return;
        }
        const t = target(gh);
        let best = pool[0] ?? null;
        let bestD = Infinity;
        pool.forEach((d) => {
          const dd = (gh.x + d.x - t.x) ** 2 + (gh.y + d.y - t.y) ** 2;
          if (dd < bestD) { bestD = dd; best = d; }
        });
        gh.dir = best;
      }
      const sendHome = (gh: Ghost, wait: number) => Object.assign(gh, { home: true, releaseAt: clock + wait, x: 12 + gh.i, y: 10, dir: null, prog: 0, scared: false });

      g.update = (dt, ready) => {
        if (ready) return null;
        clock += dt;
        if (fright > 0) {
          fright -= dt;
          if (fright <= 0) ghosts.forEach((gh) => { gh.scared = false; });
        }
        move(pac, SPEED.pac, dt, turnPac);
        eat(pac);
        if (!dots.size) return 'cleared';
        for (const gh of ghosts) {
          if (gh.home) {
            if (clock >= gh.releaseAt) Object.assign(gh, { home: false, x: 13 + (gh.i % 2), y: 8, dir: gh.i % 2 ? DIRS.right : DIRS.left, prog: 0 });
            continue;
          }
          move(gh, gh.scared ? SPEED.scared : SPEED.ghost, dt, turnGhost);
          const p = spot(pac);
          const q = spot(gh);
          if (Math.hypot(p.x - q.x, p.y - q.y) < REACH) {
            if (gh.scared) sendHome(gh, 4);
            else return 'died';
          }
        }
        return null;
      };

      const at = (s: Point) => ({ x: OX + s.x * T, y: s.y * T });
      function drawPac() {
        const frame = pac.dir ? [0, 1, 2, 1][Math.floor(clock * 16) % 4] : 1;
        const d = pac.dir ?? DIRS.left;
        const p = at(spot(pac));
        sprite(PAC[frame], p.x, p.y, { '#': '#ffd23f' }, { flip: d.x < 0, turn: d.y > 0 ? 1 : d.y < 0 ? 3 : 0 });
      }
      function drawGhost(gh: Ghost) {
        const p = at(gh.home ? gh : spot(gh));
        const step = Math.floor(clock * 8) % 2;
        if (gh.scared) {
          const blink = fright < 2 && Math.floor(clock * 6) % 2 === 0;
          sprite(SCARED[step], p.x, p.y, { '#': blink ? '#ededeb' : '#2b4bd8', f: blink ? '#ff5c5c' : '#ffb8ae' });
          return;
        }
        sprite(GHOST[step], p.x, p.y, { '#': gh.color, w: '#ffffff' });
        const d = gh.dir ?? DIRS.down;
        const ox = d.x > 0 ? 1 : 0;
        const oy = d.y < 0 ? 0 : 1;
        px(p.x + 1 + ox, p.y + 2 + oy, 1, 1, '#1b2a8a');
        px(p.x + 4 + ox, p.y + 2 + oy, 1, 1, '#1b2a8a');
      }
      g.draw = (mode) => {
        if (layer) ctx.drawImage(layer, 0, 0);
        const pulse = mode !== 'playing' || Math.floor(clock * 4) % 2 === 0;
        dots.forEach((kind, key) => {
          const [x, y] = key.split(',').map(Number);
          const X = OX + x * T;
          const Y = y * T;
          if (kind === 'dot') px(X + 2, Y + 2, 2, 2, '#ffd27a');
          else if (pulse) {
            px(X + 1, Y + 2, 4, 2, '#ffb238');
            px(X + 2, Y + 1, 2, 4, '#ffb238');
          }
        });
        ctx.save();
        ctx.beginPath();
        ctx.rect(OX, 0, COLS * T, H);
        ctx.clip();
        ghosts.forEach(drawGhost);
        drawPac();
        ctx.restore();
      };
      return g;
    }
    const GAMES: Record<ArcadeGame, GameInfo> = {
      breakout: {
        name: 'Breakout', unit: 'Ladrillos', lives: 3, per: 4, make: breakout, start: 'Espacio o clic para lanzar',
        rules: ['Ratón, dedo o ← → mueven la paleta', 'Espacio, Enter o clic lanzan la bola', '3 vidas por moneda', '5 XP por cada 4 ladrillos'],
      },
      snake: {
        name: 'Snake', unit: 'Manzanas', lives: 1, per: 3, make: snake, start: 'Una flecha o desliza para empezar',
        rules: ['Flechas, WASD o deslizar giran la serpiente', 'Los bordes y tu propia cola terminan la partida', '1 vida por moneda', '5 XP por cada 3 manzanas'],
      },
      pacman: {
        name: 'Pac-Man', unit: 'Puntos', lives: 3, per: 25, make: pacman, start: 'Una flecha o desliza para empezar',
        rules: ['Flechas, WASD o deslizar mueven a Pac-Man', 'Los puntos grandes asustan a los fantasmas: ahí te los puedes comer', '3 vidas por moneda', '5 XP por cada 25 puntos'],
      },
    };

    let gameId: ArcadeGame = 'breakout';
    try {
      const saved = localStorage.getItem(GAME_KEY);
      if (Object.hasOwn(GAMES, saved ?? '')) gameId = saved as ArcadeGame;
    } catch {   }
    let game: Game = null!;
    let mode: GameMode = 'idle';
    let lives = 0;
    let cleared = false;
    let free = false;
    let earned: number | null = null;
    let known = false;
    let localDay = '';
    let shownScore = -1;
    let last = 0;
    let raf = 0;
    const ARCADE_XP = { step: 5, max: 50 };
    const xpFor = (score: number) => Math.min(ARCADE_XP.max, Math.max(1, Math.ceil((score * ARCADE_XP.step) / GAMES[gameId].per)));

    const BOGOTA = -5 * 3600e3;
    const today = () => new Date(Date.now() + BOGOTA).toISOString().slice(0, 10);
    const isCurator = () => progress.currentUser()?.role === 'admin';
    const dailySpent = () => progress.currentUser()?.arcade?.day === today();
    // Dice si ya se usó la moneda de hoy.
    function coinUsed() {
      const u = progress.currentUser();
      if (u) return u.role !== 'admin' && dailySpent();
      try {
        if (localStorage.getItem(LOCAL_KEY) === today()) return true;
      } catch {   }
      return localDay === today();
    }
    function waitText() {
      const ms = 86400e3 - ((Date.now() + BOGOTA) % 86400e3);
      return `${pad(Math.floor(ms / 3600e3))}h ${pad(Math.floor((ms % 3600e3) / 60e3))}m`;
    }

    // Dibuja el cuadro actual del juego.
    function draw() {
      ctx.clearRect(0, 0, W, H);
      game.draw(mode);
      screen.imageSmoothingEnabled = false;
      screen.clearRect(0, 0, canvas.width, canvas.height);
      screen.drawImage(buffer, 0, 0, canvas.width, canvas.height);
    }
    // Ajusta el tamaño de la pantalla del arcade.
    function fit() {
      const k = Math.max(2, Math.ceil(((canvas.clientWidth || W * 3) * (window.devicePixelRatio || 1)) / W));
      if (canvas.width === W * k) return;
      canvas.width = W * k;
      canvas.height = H * k;
    }

    // Pinta el marcador.
    function paintHud() {
      const def = GAMES[gameId];
      $('#arcade-unit').textContent = def.unit;
      $('#arcade-score').textContent = game.total ? `${pad(game.score, String(game.total).length)}/${game.total}` : pad(game.score);
      $('#arcade-lives').textContent = '♥'.repeat(Math.max(0, lives)) + '♡'.repeat(Math.max(0, def.lives - lives));
      $('#arcade-xp').textContent = free ? 'Libre' : `+${mode === 'idle' ? 0 : earned ?? xpFor(game.score)} XP`;
      shownScore = game.score;
    }

    // Pinta el mensaje de la pantalla: elegir juego, moneda o fin.
    function paintMsg() {
      const def = GAMES[gameId];
      msg.dataset.mode = mode;
      if (mode === 'idle') {
        msg.innerHTML = coinUsed()
          ? `<p class="cab__title">${esc(def.name)}</p><p class="cab__small">Moneda usada · vuelve en ${waitText()}</p>`
          : `<p class="cab__title">${esc(def.name)}</p><p class="cab__small cab__blink">Inserta una moneda</p>`;
      } else if (mode === 'ready') {
        msg.innerHTML = `<p class="cab__small cab__blink">${lives < def.lives ? `${lives} ${lives === 1 ? 'vida' : 'vidas'} · ` : ''}${esc(def.start)}</p>`;
      } else if (mode === 'playing') {
        msg.innerHTML = '';
      } else {
        const xp = earned ?? xpFor(game.score);
        const reward = free ? 'partida libre, sin XP' : progress.currentUser() ? `+${xp} XP` : `${xp} XP sin guardar`;
        msg.innerHTML = `<p>${cleared ? '¡Pantalla limpia!' : 'Fin del juego'}</p>
          <p class="cab__small">${pad(game.score)} ${esc(def.unit.toLowerCase())} · ${reward}</p>
          <p class="cab__small">${isCurator() ? 'Curaduría: otra moneda cuando quieras' : `Otra moneda en ${waitText()}`}</p>`;
      }
    }

    const holdPage = (e: Event) => { if (!(e.target as HTMLElement).closest?.('[role="dialog"]')) e.preventDefault(); };
    let held = false;
    let pageH = 0;
    // Bloquea el scroll de la página mientras se juega en el celular.
    function holdScroll(on: boolean) {
      if (on === held) return;
      held = on;
      document.documentElement.classList.toggle('is-gaming', on);
      if (on) {
        document.addEventListener('touchmove', holdPage, { passive: false });
        pageH = document.body.offsetHeight;
        relayout.observe(document.body);
      } else {
        document.removeEventListener('touchmove', holdPage);
        relayout.disconnect();
      }
    }
    const frameScreen = (smooth: boolean) => screenEl.scrollIntoView({ block: 'start', behavior: smooth && !reduceMotion.matches ? 'smooth' : 'instant' });
    const relayout = new ResizeObserver(() => {
      const h = document.body.offsetHeight;
      if (held && h !== pageH) frameScreen(false);
      pageH = h;
    });
    window.addEventListener('resize', () => { if (held) frameScreen(false); });

    // Pinta la pantalla según el estado del arcade.
    function paint() {
      const def = GAMES[gameId];
      const busy = mode === 'ready' || mode === 'playing';
      const used = coinUsed();
      const curator = isCurator();
      coinBtn.disabled = !known || busy || used;
      coinLabel.textContent = !known ? 'Cargando…' : busy ? 'En juego…' : used ? 'Moneda usada' : curator && dailySpent() ? 'Moneda de curaduría' : 'Insertar moneda';
      if (curator) {
        if (busy) note.textContent = free ? 'Curaduría: partida libre, no suma XP.' : 'Curaduría: esta partida suma XP; las siguientes de hoy son libres.';
        else note.textContent = dailySpent()
          ? 'Curaduría: monedas ilimitadas. Ya jugaste la partida con XP de hoy; las demás son libres.'
          : 'Curaduría: monedas ilimitadas. La primera partida de cada día suma XP a tu credencial.';
      } else if (progress.currentUser()) {
        note.textContent = used && !busy
          ? `Vuelve en ${waitText()} por otra moneda. El XP va a tu credencial.`
          : 'Una moneda por día (hora de Bogotá): elige el juego antes de insertarla. El XP va a tu credencial.';
      } else {
        note.innerHTML = `${used && !busy ? `Vuelve en ${waitText()} por otra moneda.` : 'Una moneda por día: elige el juego antes de insertarla.'} Sin credencial juegas igual, pero el XP no se guarda. <a class="link" href="/cuenta#registro">Crear credencial →</a>`;
      }
      $$<HTMLButtonElement>('[data-game]', pickEl).forEach((b) => {
        b.setAttribute('aria-pressed', String(b.dataset.game === gameId));
        b.disabled = busy;
      });
      rulesEl.innerHTML = [...def.rules, `Hasta ${ARCADE_XP.max} XP por partida`].map((rule) => `<li>${esc(rule)}</li>`).join('');
      canvas.setAttribute('aria-label', `${def.name}. ${def.rules[0]}. ${def.rules[1]}.`);
      cab.classList.toggle('is-playing', busy);
      holdScroll(busy);
      paintMsg();
      paintHud();
    }
    // Elige un juego.
    function choose(id: ArcadeGame) {
      if (!Object.hasOwn(GAMES, id) || mode === 'ready' || mode === 'playing') return;
      gameId = id;
      try {
        localStorage.setItem(GAME_KEY, id);
      } catch {   }
      game = GAMES[id].make();
      game.reset();
      lives = GAMES[id].lives;
      mode = 'idle';
      earned = null;
      free = false;
      draw();
      paint();
    }

    // Empieza la partida.
    function play() {
      if (mode !== 'ready') return;
      mode = 'playing';
      game.launch?.();
      paintMsg();
    }

    // Bucle del juego: avanza y dibuja en cada cuadro de animación.
    function loop() {
      cancelAnimationFrame(raf);
      last = performance.now();
      const frame = (t: number) => {
        const dt = Math.min(0.033, Math.max(0, (t - last) / 1000));
        last = t;
        const result = game.update(dt, mode === 'ready');
        if (game.score !== shownScore) paintHud();
        if (result === 'died') {
          lives -= 1;
          if (lives > 0) {
            mode = 'ready';
            game.respawn();
            paint();
          } else end(false);
        } else if (result === 'cleared' || result === 'over') end(result === 'cleared');
        draw();
        if (mode === 'ready' || mode === 'playing') raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    }

    // Prepara una partida nueva.
    function start() {
      game = GAMES[gameId].make();
      game.reset();
      lives = GAMES[gameId].lives;
      cleared = false;
      earned = null;
      mode = 'ready';
      paint();
      loop();
      frameScreen(true);
      canvas.focus({ preventScroll: true });
    }

    // Termina la partida y guarda el puntaje y el XP.
    async function end(win: boolean) {
      mode = 'over';
      cleared = win;
      cancelAnimationFrame(raf);
      game.release?.();
      draw();
      paint();
      if (!progress.currentUser()) return;
      try {
        const data = await api<UserResponse & { xp: number }>('/api/auth/arcade', { method: 'POST', body: { step: 'finish', score: game.score } });
        earned = data.xp;
        if (data.xp > 0) progress.gainXp(data.user, data.xp, `Arcade · ${GAMES[gameId].name}`);
        else progress.takeUser(data.user);
      } catch (err) {
        notify((err as Error).message, { tone: 'error' });
      }
      paint();
    }

    // Gasta la moneda del día y empieza a jugar.
    async function insertCoin() {
      if (!known || mode === 'ready' || mode === 'playing' || coinUsed()) return;
      coinBtn.disabled = true;
      coinBtn.classList.remove('is-in');
      void coinBtn.offsetWidth;
      coinBtn.classList.add('is-in');
      try {
        if (progress.currentUser()) {
          const { user } = await api<UserResponse>('/api/auth/arcade', { method: 'POST', body: { step: 'start', game: gameId } });
          free = Boolean(user.arcade?.free);
          progress.takeUser(user);
        } else {
          free = false;
          localDay = today();
          try {
            localStorage.setItem(LOCAL_KEY, localDay);
          } catch {   }
        }
        unlock('primera-moneda');
        start();
      } catch (err) {
        notify((err as Error).message, { tone: 'error' });
        paint();
      }
    }

    coinBtn.insertAdjacentHTML('afterbegin', `<span class="cab__coin-icon">${progress.COIN}</span>`);
    coinBtn.addEventListener('click', insertCoin);
    pickEl.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-game]');
      if (btn) choose(btn.dataset.game as ArcadeGame);
    });

    const KEYS: Record<string, Dir | 'action'> = { ArrowLeft: 'left', a: 'left', ArrowRight: 'right', d: 'right', ArrowUp: 'up', w: 'up', ArrowDown: 'down', s: 'down', ' ': 'action', Enter: 'action' };
    const keyOf = (e: KeyboardEvent) => KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    const active = () => mode === 'ready' || mode === 'playing';
    canvas.addEventListener('keydown', (e) => {
      const k = keyOf(e);
      if (!active() || !k) return;
      e.preventDefault();
      if (k === 'action') {
        play();
        return;
      }
      if (mode === 'ready' && game.steer) play();
      game.key(k, true);
    });
    canvas.addEventListener('keyup', (e) => {
      const k = keyOf(e);
      if (k && k !== 'action') game.key(k, false);
    });
    canvas.addEventListener('blur', () => game.release?.());

    let swipe: Point | null = null;
    const toXY = (e: PointerEvent) => {
      const box = canvas.getBoundingClientRect();
      return { x: ((e.clientX - box.left) / box.width) * W, y: ((e.clientY - box.top) / box.height) * H };
    };
    screenEl.addEventListener('pointerdown', (e) => {
      if (!active()) return;
      const p = toXY(e);
      if (e.pointerType !== 'mouse') screenEl.setPointerCapture?.(e.pointerId);
      if (game.aim) game.pointer!(p.x);
      else swipe = p;
      play();
    });
    screenEl.addEventListener('pointermove', (e) => {
      if (!active()) return;
      const p = toXY(e);
      if (game.aim) {
        game.pointer!(p.x);
        return;
      }
      if (!swipe) return;
      const dx = p.x - swipe.x;
      const dy = p.y - swipe.y;
      if (Math.hypot(dx, dy) < 24) return;
      game.key(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'), true);
      swipe = p;
    });
    ['pointerup', 'pointercancel'].forEach((type) => screenEl.addEventListener(type, () => { swipe = null; }));

    progress.subscribe(paint);
    progress.whenReady().then(() => {
      known = true;
      paint();
    });
    setInterval(() => { if (mode === 'idle' || mode === 'over') paint(); }, 30000);
    fit();
    choose(gameId);
    new ResizeObserver(() => {
      fit();
      draw();
    }).observe(canvas);
  })();
  // Buscador de la barra: piezas, drops, zonas y secciones, de lo que más coincide a lo que menos.
  const bar = $('.bar');
  const seek = $('#seek');
  const seekInput = $<HTMLInputElement>('#seek-input');
  const seekPanel = $('#seek-panel');
  const seekList = $('#seek-list');
  const seekOpenBtn = $('[data-seek-open]');
  // Hasta 1279 px el buscador es un botón; al abrirlo, la barra entera se vuelve el buscador.
  const seekNarrow = window.matchMedia('(max-width: 1279px)');
  // Cuántos resultados de cada tipo y en qué orden.
  const SEEK_LIMITS: Record<string, number> = { pieza: 6, drop: 3, zona: 3, seccion: 3 };
  const SEEK_RANK: Record<string, number> = { pieza: 4, drop: 3, zona: 2, seccion: 1 };
  const SEEK_GROUPS: Record<string, string> = { pieza: 'Piezas', drop: 'Drops', zona: 'Zonas', seccion: 'Ir a', encargo: '¿No está en el archivo?', reciente: 'Búsquedas recientes' };
  const RECENT_KEY = 'dz.seek.recent';
  const seekCache = new Map<string, SuggestResponse>();
  const seekFailed = new Map<string, string>();
  let seekOptions: SeekOption[] = [];
  let seekActive = -1;
  let seekTimer = 0;

  const seekClean = (s?: string | null) => fold(s ?? '').replace(/\s+/g, ' ').trim();
  const seekWords = () => seekClean(seekInput.value).split(' ').filter(Boolean).slice(0, 6);
  const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const startsWord = (v: string, t: string) => new RegExp(`(?:^|[^a-z0-9])${reEsc(t)}`).test(v);
  const hasWord = (v: string, t: string) => (t.length < 3 ? startsWord(v, t) : v.includes(t));
  // Qué tan bien coincide la búsqueda con un texto, igual que en lib/search.ts.
  function matchScore(value: string | null, words: string[]) {
    const v = seekClean(value);
    const q = words.join(' ');
    if (!v || !q) return 0;
    if (v === q) return 100;
    if (v.startsWith(q)) return 90;
    if (startsWord(v, q)) return 80;
    if (q.length >= 3 && v.includes(q)) return 65;
    if (words.every((t) => startsWord(v, t))) return 60;
    if (words.every((t) => hasWord(v, t))) return 45;
    return 0;
  }

  // Resalta lo que coincide con la búsqueda, sin importar tildes ni mayúsculas.
  function marked(text: string, words: string[]) {
    const chars = [...String(text ?? '')];
    let flat = '';
    const at: number[] = [];
    chars.forEach((c, i) => {
      for (const f of fold(c)) {
        flat += f;
        at.push(i);
      }
    });
    const on = chars.map(() => false);
    for (const w of words) {
      for (let from = flat.indexOf(w); from !== -1; from = flat.indexOf(w, from + 1)) {
        if (w.length < 3 && /[a-z0-9]/.test(flat[from - 1] ?? '')) continue;
        for (let k = from; k < from + w.length; k += 1) on[at[k]] = true;
      }
    }
    let html = '';
    chars.forEach((c, i) => {
      if (on[i] && !on[i - 1]) html += '<mark>';
      html += esc(c);
      if (on[i] && !on[i + 1]) html += '</mark>';
    });
    return html;
  }

  // Cuánto le queda a un drop, en corto.
  const closesIn = (iso: string) => {
    const min = Math.floor((Date.parse(iso) - Date.now()) / 60000);
    if (min <= 0) return 'cerrado';
    if (min >= 1440) return `cierra en ${Math.floor(min / 1440)} d ${Math.floor((min % 1440) / 60)} h`;
    return min >= 60 ? `cierra en ${Math.floor(min / 60)} h ${min % 60} min` : `cierra en ${min} min`;
  };

  // Secciones y páginas, con las palabras con que la gente las busca.
  const PLACES: Place[] = [
    { label: () => copy('indice.title', 'Índice'), desc: () => `Las ${num(state.total)} piezas del archivo, por zona`, go: '#indice', keys: 'catalogo productos piezas archivo tienda todo' },
    { label: () => copy('drops.title', 'Drops'), desc: () => 'Bundles de piezas más baratos juntos', go: '#drops', keys: 'bundle combo kit promocion oferta descuento paquete' },
    { label: () => copy('niveles.title', 'Niveles'), desc: () => 'Programa de lealtad: cada compra suma XP y baja el precio', go: '#niveles', keys: 'nivel xp lealtad puntos descuento novato adepto leyenda mitico beneficios envio gratis' },
    { label: () => 'Logros', desc: () => 'En tu credencial: lo que se desbloquea recorriendo el archivo', href: '/cuenta', keys: 'logro logros trofeo insignia medalla secreto' },
    { label: () => copy('encargos.title', 'Encargos'), desc: () => 'Pide una pieza que no está y te la buscamos', go: '#encargos', keys: 'encargo pedido especial importar conseguir buscar pieza cotizar' },
    { label: () => copy('visita.title', 'Visítanos'), desc: () => `${copy('visita.address', 'Cra. 7 #23-65')} · hoy ${todayHours()}`, go: '#visita', keys: 'tienda fisica local direccion ubicacion mapa horario abierto bogota como llegar waze recoger' },
    { label: () => copy('correo.nav', 'Correo'), desc: () => 'Te avisamos de cada drop al instante', go: '#correo', keys: 'newsletter suscribir avisos notificaciones email correo' },
    { label: () => copy('arcade.title', 'Arcade'), desc: () => 'La moneda del día: Breakout, Snake y Pac-Man', go: '#arcade', keys: 'juego jugar breakout snake pacman pac-man moneda maquinita' },
    { label: () => 'Carrito', desc: () => `Lo que vas a llevar · ${pad(state.slots)} ${state.slots === 1 ? 'slot' : 'slots'}`, run: () => openCart(), keys: 'carro inventario compra comprar pagar checkout bolsa' },
    { label: () => 'Mi cuenta', desc: () => 'Tu credencial: entrar, registrarte, tu nivel y tu contraseña', href: '/cuenta', keys: 'cuenta credencial perfil entrar login iniciar sesion registro registrarse contrasena clave olvide' },
    { label: () => 'Pedidos', desc: () => 'Tus pedidos y la guía de cada envío', href: '/cuenta#pedidos', keys: 'pedido compras envio envios guia rastreo seguimiento interrapidisimo entrega domicilio' },
    { label: () => 'Privacidad', desc: () => 'Cómo tratamos tus datos (Ley 1581 de 2012)', href: '/privacidad', keys: 'datos politica habeas data ley 1581 privacidad terminos' },
    { label: () => 'Terminal', desc: () => 'Comandos para recorrer el archivo con el teclado', run: () => openTerm(), keys: 'terminal comandos consola atajos teclado' },
    { label: () => 'Curaduría', desc: () => 'El panel para editar la tienda', href: '/admin', keys: 'curaduria admin administrador panel editar', admin: true },
  ];

  // Zonas, drops y secciones se buscan aquí mismo, sin esperar al servidor.
  function localResults(words: string[]) {
    const out: SeekHit[] = [];
    for (const z of zoneList) {
      const score = matchScore(z.label, words) * (state.counts?.counts?.[z.key] === 0 ? 0.6 : 1);
      if (score) out.push({ type: 'zona', score: Math.round(score), zone: z });
    }
    for (const d of state.drops) {
      const score = Math.max(
        matchScore(d.title, words),
        matchScore(`drop ${d.number} #${pad(d.number, 3)} ${d.code}`, words),
        matchScore(d.specs, words) * 0.6,
        ...d.items.map((p) => matchScore(p.name, words) * 0.6),
      );
      if (score) out.push({ type: 'drop', score: Math.round(score), drop: d });
    }
    for (const place of PLACES) {
      if (place.admin && !termCurator()) continue;
      const score = Math.max(matchScore(place.label(), words), matchScore(place.keys, words) * 0.85);
      if (score) out.push({ type: 'seccion', score: Math.round(score), place });
    }
    return out;
  }

  // Agrupa los resultados por tipo y ordena los grupos por su mejor puntaje.
  function groupResults(items: SeekHit[]) {
    const groups = new Map<SeekHit['type'], SeekHit[]>();
    for (const it of [...items].sort((a, b) => b.score - a.score)) {
      if (!groups.has(it.type)) groups.set(it.type, []);
      const list = groups.get(it.type)!;
      if (list.length < SEEK_LIMITS[it.type]) list.push(it);
    }
    return [...groups].sort(([ta, a], [tb, b]) => b[0].score - a[0].score || SEEK_RANK[tb] - SEEK_RANK[ta]);
  }

  // Últimas búsquedas guardadas en este navegador.
  function recentSearches() {
    try {
      const list = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
      return Array.isArray(list) ? list.filter((s) => typeof s === 'string' && s.trim()).slice(0, 5) : [];
    } catch {
      return [];
    }
  }
  // Guarda una búsqueda en el historial.
  function rememberSearch(q: string) {
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify([q, ...recentSearches().filter((s) => seekClean(s) !== seekClean(q))].slice(0, 5)));
    } catch {
    }
  }

  // HTML de cada opción y lo que hace al elegirla.
  function seekOption(it: SeekItem, words: string[], raw: string): SeekOption | null {
    const opt = (html: string, run: () => void, extra = '') => ({ html, run, extra });
    switch (it.type) {
      case 'pieza': {
        const p = it.product;
        const tag = p.stock <= 0 ? '<span class="row__tag" data-tone="out">Agotado</span>'
          : dropsWith(p.id).length ? '<span class="row__tag" data-tone="drop">Drop</span>' : '';
        const meta = [`nº ${marked(entryNo(p), words)}`, esc(ZONES[p.category] ?? ''), marked(p.subtitle, words)].filter(Boolean).join(' · ');
        return opt(`
          <span class="seek__thumb">${thumb(p)}</span>
          <span class="seek__main"><span class="seek__name">${marked(p.name, words)}${tag}</span><span class="seek__meta mono">${meta}</span></span>
          <span class="seek__side mono">${money(p.priceCents)}</span>`,
        () => select(p.id, { open: true }),
        ` data-zone="${esc(p.category)}"${toneOf(p) ? ` style="--tone:${toneOf(p)}"` : ''}`);
      }
      case 'drop': {
        const d = it.drop;
        return opt(`
          <span class="seek__thumb seek__thumb--drop px">${pad(d.number, 3)}</span>
          <span class="seek__main"><span class="seek__name">${marked(d.title, words)}</span><span class="seek__meta mono">Drop · ${pad(d.items.length)} piezas · ${closesIn(d.endsAt)}</span></span>
          <span class="seek__side mono">${money(d.priceCents)}</span>`,
        () => showDrop(d.code));
      }
      case 'zona': {
        const z = it.zone;
        const count = state.counts?.counts?.[z.key];
        return opt(`
          <span class="seek__thumb seek__thumb--zone px">${count === undefined ? '··' : pad(count)}</span>
          <span class="seek__main"><span class="seek__name">${marked(z.label, words)}</span><span class="seek__meta mono">Zona${count === undefined ? '' : ` · ${count === 1 ? '1 pieza' : `${num(count)} piezas`}`}</span></span>
          <span class="seek__side mono">filtrar →</span>`,
        () => {
          search.value = '';
          state.query = '';
          setZone(z.key);
          goTo('#indice');
        },
        ` data-zone="${esc(z.key)}"`);
      }
      case 'seccion': {
        const { place } = it;
        return opt(`
          <span class="seek__thumb seek__thumb--place mono">${place.go ? '#' : '↗'}</span>
          <span class="seek__main"><span class="seek__name">${marked(place.label(), words)}</span><span class="seek__meta mono">${esc(place.desc())}</span></span>
          <span class="seek__side mono">${place.href ? 'abrir →' : 'ir →'}</span>`,
        () => {
          if (place.go) goTo(place.go);
          else if (place.href) window.location.href = place.href;
          else place.run!();
        });
      }
      case 'todas':
        return opt(`
          <span class="seek__thumb seek__thumb--place mono">≡</span>
          <span class="seek__main"><span class="seek__name seek__name--mono mono">Ver las ${num(it.matched)} piezas en el índice</span></span>
          <span class="seek__side mono">→</span>`,
        () => {
          search.value = raw;
          state.query = raw;
          setZone('todo');
          goTo('#indice');
        });
      case 'encargo':
        return opt(`
          <span class="seek__thumb seek__thumb--place mono">?</span>
          <span class="seek__main"><span class="seek__name">Encárganos «${esc(raw)}»</span><span class="seek__meta mono">La buscamos por ti y te escribimos por WhatsApp</span></span>
          <span class="seek__side mono">→</span>`,
        () => {
          huntForm.elements.pieza.value = raw;
          goTo('#encargos');
          setTimeout(() => huntForm.elements.whatsapp.focus({ preventScroll: true }), reduceMotion.matches ? 0 : 450);
        });
      case 'reciente':
        return opt(`
          <span class="seek__thumb seek__thumb--place mono">↺</span>
          <span class="seek__main"><span class="seek__name">${esc(it.text)}</span></span>
          <span class="seek__side mono">buscar</span>`,
        () => {
          seekInput.value = it.text;
          openSeek();
        });
      default:
        return null;
    }
  }

  // Pinta el panel de resultados.
  function renderSeek() {
    const raw = seekInput.value.trim().slice(0, 60);
    const words = seekWords();
    const key = words.join(' ');
    const groups: SeekGroup[] = [];
    let note = '';
    let hl = words;

    if (!words.length) {
      const recent: SeekItem[] = recentSearches().map((text) => ({ type: 'reciente', text }));
      if (recent.length) groups.push(['reciente', recent]);
      groups.push(['zona', zoneList.map((zone) => ({ type: 'zona', zone }))]);
    } else {
      const data = seekCache.get(key);
      const fixed = data?.corrected ? data.corrected.split(' ') : null;
      if (fixed) hl = [...words, ...fixed];
      let items = localResults(words);
      if (fixed && !items.length) items = localResults(fixed);
      if (data) items.push(...data.products.map((product): SeekHit => ({ type: 'pieza', score: product.score, product })));
      groups.push(...groupResults(items));
      const pieces = groups.find(([type]) => type === 'pieza');
      if (pieces && data!.matched > pieces[1].length) pieces[1].push({ type: 'todas', matched: data!.matched });
      if (seekFailed.has(key)) note = `&gt; no pudimos buscar piezas (${esc(seekFailed.get(key))}).`;
      else if (!data) note = '&gt; buscando piezas<span class="cursor" aria-hidden="true"></span>';
      else if (fixed) note = `Sin resultados para «${esc(raw)}» · mostrando <b>«${esc(data.corrected)}»</b>`;
      else if (!groups.length) note = `&gt; 0 coincidencias para «${esc(raw)}». Ni con un 20 natural.`;
      if (data && !data.matched && raw.length >= 3 && !groups.some(([type]) => type === 'seccion')) groups.push(['encargo', [{ type: 'encargo' }]]);
    }

    seekOptions = [];
    const html = groups.map(([type, list]) => `
      <div class="seek__group" role="group" aria-label="${esc(SEEK_GROUPS[type])}">
        <p class="seek__label mono" aria-hidden="true">${esc(SEEK_GROUPS[type])}</p>
        ${list.map((it) => {
          const o = seekOption(it, hl, raw)!;
          const i = seekOptions.push(o) - 1;
          return `<div class="seek__opt" id="seek-opt-${i}" role="option" aria-selected="false" data-i="${i}"${o.extra}>${o.html}</div>`;
        }).join('')}
      </div>`).join('');
    seekList.innerHTML = `${note ? `<p class="seek__note mono">${note}</p>` : ''}${html}`;
    seekActive = Math.min(seekActive, seekOptions.length - 1);
    paintSeekActive();
  }

  // Marca la opción activa al moverse con el teclado.
  function paintSeekActive() {
    $$('.seek__opt', seekList).forEach((el) => el.setAttribute('aria-selected', String(Number(el.dataset.i) === seekActive)));
    const active = seekActive >= 0 ? $(`#seek-opt-${seekActive}`) : null;
    if (active) {
      seekInput.setAttribute('aria-activedescendant', active.id);
      active.scrollIntoView({ block: 'nearest' });
    } else {
      seekInput.removeAttribute('aria-activedescendant');
    }
  }

  // Lo de aquí sale al instante; las piezas, cuando responde el servidor.
  function querySeek() {
    const key = seekWords().join(' ');
    clearTimeout(seekTimer);
    renderSeek();
    if (!key || seekCache.has(key)) return;
    seekTimer = setTimeout(async () => {
      try {
        const data = await api<SuggestResponse>(`/api/catalog?suggest=${encodeURIComponent(key)}`);
        data.products.forEach((p) => state.known.set(p.id, p));
        seekFailed.delete(key);
        seekCache.set(key, data);
        if (seekCache.size > 60) seekCache.delete(seekCache.keys().next().value!);
      } catch (err) {
        seekFailed.set(key, (err as Error).message);
      }
      if (!seekPanel.hidden && seekWords().join(' ') === key) renderSeek();
    }, 140);
  }

  const seekIsOpen = () => !seekPanel.hidden;
  // Abre el buscador.
  function openSeek() {
    if (!menu.hidden) setMenu(false, false);
    bar.classList.add('is-seeking');
    seekOpenBtn.setAttribute('aria-expanded', 'true');
    seekInput.setAttribute('aria-expanded', 'true');
    seekPanel.hidden = false;
    if (seekNarrow.matches && !desktop.matches) document.body.classList.add('is-locked');
    if (document.activeElement !== seekInput) seekInput.focus();
    seekActive = -1;
    querySeek();
  }
  // Cierra el buscador.
  function closeSeek({ restoreFocus = false } = {}) {
    if (!seekIsOpen() && !bar.classList.contains('is-seeking')) return;
    clearTimeout(seekTimer);
    seekPanel.hidden = true;
    seekInput.setAttribute('aria-expanded', 'false');
    seekInput.removeAttribute('aria-activedescendant');
    bar.classList.remove('is-seeking');
    seekOpenBtn.setAttribute('aria-expanded', 'false');
    if (cartEl.hidden && term.hidden && menu.hidden && !viewer.classList.contains('is-open')) document.body.classList.remove('is-locked');
    const hadFocus = document.activeElement === seekInput;
    if (hadFocus) seekInput.blur();
    if (restoreFocus && hadFocus && seekNarrow.matches) seekOpenBtn.focus();
  }
  // Ejecuta la opción elegida.
  function pickSeek(i: number) {
    const o = seekOptions[i];
    if (!o) return;
    const raw = seekInput.value.trim();
    if (raw) rememberSearch(raw);
    closeSeek();
    o.run();
  }

  seekOpenBtn.addEventListener('click', openSeek);
  $('[data-seek-close]').addEventListener('click', () => {
    seekInput.value = '';
    closeSeek({ restoreFocus: true });
  });
  seekInput.addEventListener('focus', () => { if (!seekIsOpen()) openSeek(); });
  seekInput.addEventListener('input', () => {
    if (!seekIsOpen()) return openSeek();
    seekActive = -1;
    return querySeek();
  });
  seekInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!seekIsOpen()) openSeek();
      if (!seekOptions.length) return;
      const n = seekOptions.length;
      seekActive = seekActive < 0 ? (e.key === 'ArrowDown' ? 0 : n - 1) : (seekActive + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
      paintSeekActive();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pickSeek(seekActive >= 0 ? seekActive : 0);
    }
  });
  // El clic en una opción no le quita el foco al campo.
  seekPanel.addEventListener('mousedown', (e) => e.preventDefault());
  seekList.addEventListener('click', (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('.seek__opt');
    if (el) pickSeek(Number(el.dataset.i));
  });
  seekList.addEventListener('pointermove', (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('.seek__opt');
    if (!el || e.pointerType !== 'mouse' || Number(el.dataset.i) === seekActive) return;
    seekActive = Number(el.dataset.i);
    paintSeekActive();
  });
  // Un clic fuera del buscador lo cierra.
  document.addEventListener('pointerdown', (e) => {
    if (seekIsOpen() && !seek.contains(e.target as Node) && !seekOpenBtn.contains(e.target as Node)) closeSeek();
  });
  document.addEventListener('focusin', (e) => {
    if (seekIsOpen() && !seek.contains(e.target as Node)) closeSeek();
  });
  seekNarrow.addEventListener('change', () => closeSeek());

  // Teclado global: código Konami y atajos de la terminal, el buscador y Esc.
  document.addEventListener('keydown', (e) => {
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    konamiPos = key === KONAMI[konamiPos] ? konamiPos + 1 : key === KONAMI[0] ? 1 : 0;
    if (konamiPos === KONAMI.length) {
      konamiPos = 0;
      konami();
    }

    const typing = (e.target as HTMLElement).closest<HTMLElement>('input, textarea, [contenteditable]');
    if ((e.ctrlKey || e.metaKey) && key === 'k') {
      e.preventDefault();
      if (term.hidden) openTerm();
      else closeTerm();
      return;
    }
    if (e.key === 'Escape') {
      if (seekIsOpen()) closeSeek({ restoreFocus: true });
      else if (!term.hidden) closeTerm();
      else if (!cartEl.hidden) closeCart();
      else if (zoom.on) setZoom(false);
      else if (viewer.classList.contains('is-open')) closeSheet();
      else if (!menu.hidden) setMenu(false);
      return;
    }
    if (typing) return;
    if (e.key === '/') {
      e.preventDefault();
      openSeek();
    } else if (e.key === ':') {
      e.preventDefault();
      openTerm();
    }
  });

  // Encargos: formulario para pedir una pieza que no está en el archivo.
  const huntForm = $<FieldsForm>('#hunt-form');
  const huntLog = $('#hunt-log');
  const huntStamp = $('#hunt-stamp');
  const huntCode = $('#hunt-code');

  huntForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const piece = huntForm.elements.pieza;
    const phone = huntForm.elements.whatsapp;
    const submit = huntForm.querySelector<HTMLButtonElement>('[type="submit"]')!;
    piece.removeAttribute('aria-invalid');
    phone.removeAttribute('aria-invalid');
    huntLog.dataset.state = 'error';

    if (piece.value.trim().length < 3) {
      piece.setAttribute('aria-invalid', 'true');
      huntLog.textContent = 'Dinos qué pieza buscas (mínimo 3 caracteres).';
      piece.focus();
      return;
    }
    if (!/^3\d{9}$/.test(phone.value.replace(/[\s().-]/g, '').replace(/^\+?57(?=3\d{9}$)/, ''))) {
      phone.setAttribute('aria-invalid', 'true');
      huntLog.textContent = 'Escribe tu WhatsApp: un celular de 10 dígitos que empiece por 3.';
      phone.focus();
      return;
    }
    const consent = huntForm.elements.consent;
    consent.removeAttribute('aria-invalid');
    if (!consent.checked) {
      consent.setAttribute('aria-invalid', 'true');
      huntLog.textContent = 'Para enviar la ficha, marca la casilla de la política de tratamiento de datos.';
      consent.focus();
      return;
    }

    submit.disabled = true;
    delete huntLog.dataset.state;
    huntLog.textContent = 'Archivando tu ficha…';
    try {
      const { code } = await api<{ code: string }>('/api/special-orders', { method: 'POST', body: { piece: piece.value, whatsapp: phone.value, consent: true } });
      huntCode.textContent = `nº ${code}`;
      huntStamp.innerHTML = `Recibido<br>${esc(code)}`;
      huntStamp.hidden = false;
      huntForm.classList.add('is-stamped');
      huntLog.dataset.state = 'ok';
      huntLog.textContent = copy('encargos.success', 'Ficha {codigo} archivada. Te escribimos por WhatsApp en menos de 48 h.').replace('{codigo}', code);
      huntForm.reset();
      unlock('cazador');
    } catch (err) {
      huntLog.dataset.state = 'error';
      huntLog.textContent = (err as Error).message;
    } finally {
      submit.disabled = false;
    }
  });

  // Correo: suscripción a los avisos de drops.
  const joinForm = $<FieldsForm>('#join-form');
  const joinMsg = $('#join-msg');
  joinForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = joinForm.elements.email;
    const submit = joinForm.querySelector<HTMLButtonElement>('[type="submit"]')!;
    if (!email.checkValidity()) {
      email.setAttribute('aria-invalid', 'true');
      joinMsg.dataset.state = 'error';
      joinMsg.textContent = 'Revisa tu correo: falta algo (ej. nombre@correo.com).';
      email.focus();
      return;
    }
    email.removeAttribute('aria-invalid');
    const consent = joinForm.elements.consent;
    consent.removeAttribute('aria-invalid');
    if (!consent.checked) {
      consent.setAttribute('aria-invalid', 'true');
      joinMsg.dataset.state = 'error';
      joinMsg.textContent = 'Para suscribirte, marca la casilla de la política de tratamiento de datos.';
      consent.focus();
      return;
    }
    submit.disabled = true;
    try {
      const res = await api<{ already?: boolean }>('/api/subscribe', {
        method: 'POST',
        body: { email: email.value, website: joinForm.elements.website.value, consent: true },
      });
      joinMsg.dataset.state = 'ok';
      joinMsg.textContent = res.already
        ? copy('correo.already', 'Ya estabas en la lista. Nos vemos en el próximo drop.')
        : copy('correo.success', 'Listo: te avisamos al instante cada vez que salga un drop. Te damos la bienvenida a la zona.');
      joinForm.reset();
      unlock('en-la-lista');
    } catch (err) {
      joinMsg.dataset.state = 'error';
      joinMsg.textContent = (err as Error).message;
    } finally {
      submit.disabled = false;
    }
  });

  // Vuelta del enlace «darte de baja» de un correo de drops.
  const baja = new URLSearchParams(window.location.search).get('baja');
  if (baja) {
    joinMsg.removeAttribute('data-cms');
    joinMsg.dataset.state = 'ok';
    joinMsg.textContent = baja === 'ok'
      ? 'Listo: te diste de baja y ya no te llegarán avisos de drops. Si fue un error, vuelve a suscribirte aquí.'
      : 'Ese enlace de baja ya se usó: no estás en la lista.';
    window.history.replaceState(null, '', `${window.location.pathname}#correo`);
  }

  // Cuenta: la barra muestra la credencial con su nivel y, si es admin, la curaduría.
  function renderAccount() {
    if (!state.user) return;
    const user = progress.currentUser() ?? state.user;
    const s = progress.stats();
    const link = $('[data-account]');
    const shown = user.nickname || user.name.split(' ')[0];
    const label = Array.from(shown).length > 16 ? `${Array.from(shown).slice(0, 15).join('')}…` : shown;
    const level = `Lv ${pad(s.level)} · ${progress.levelName(s.level)}`;
    if (!$('.avatar', link)) {
      link.innerHTML = '<span class="avatar" aria-hidden="true"></span><span data-account-label></span><span class="bar__lv lv mono" aria-hidden="true"></span>';
    }
    progress.paintAvatar($('.avatar', link), { name: shown, color: user.avatarColor, level: s.level, ratio: s.ratio });
    $('[data-account-label]', link).textContent = label;
    const tag = $('.bar__lv', link);
    tag.dataset.lv = String(s.level);
    tag.textContent = `Lv${s.level}`;
    link.setAttribute('aria-label', `Tu credencial: ${user.nickname ? `${user.nickname} (${user.name})` : user.name} · ${level}`);
    link.title = `${level} · ${num(s.xp)}${s.next ? ` / ${num(s.next)}` : ''} XP`;
  }

  // Nota bajo la escalera de niveles con el progreso de la credencial.
  function renderLadderNote() {
    const note = $('#ladder-note');
    const s = progress.stats();
    if (!state.user) {
      const local = s.count
        ? ` Llevas ${s.count} ${s.count === 1 ? 'logro' : 'logros'} en este navegador: pasan a tu credencial cuando la crees.`
        : '';
      note.innerHTML = `<span data-cms="niveles.note">${esc(copy('niveles.note', 'Las credenciales de jugador ya están abiertas.'))}</span>${esc(local)} <a class="link" href="/cuenta#registro">Crea la tuya →</a>`;
      return;
    }
    note.innerHTML = `Tu credencial: <b>${esc(progress.displayName(progress.currentUser() ?? state.user))}</b> · <span class="lv" data-lv="${s.level}">Lv ${pad(s.level)} · ${esc(progress.levelName(s.level))}</span> · ${num(s.xp)} XP. ${esc(progress.nextStep(s))} <a class="link" href="/cuenta">Ver credencial →</a>`;
  }

  // Consulta la sesión y pinta la cuenta.
  async function loadAccount() {
    let user: PublicUser | null = null;
    try {
      ({ user } = await api<UserResponse>('/api/auth/me'));
    } catch {
    }
    state.user = user;
    if (user) {
      $('[data-account-menu]').lastChild!.textContent = 'Mi credencial';
      $('[data-admin-link]').hidden = user.role !== 'admin';
    }
    progress.setUser(user);
  }

  progress.subscribe(() => {
    const current = findProduct(state.selectedId);
    if (current) paintPerk(current);
    if (state.dropsLoaded) renderDrops();
    paintCartPerk();
    paintSeen();
    renderLadder();
    renderLadderNote();
    renderAccount();
  });

  // Visítanos: dirección, horario en vivo (hora de Bogotá) y plano.
  const DAYS: [DayKey, string, string, string][] = [
    ['lun', 'Lun', 'el lunes', 'Monday'], ['mar', 'Mar', 'el martes', 'Tuesday'], ['mie', 'Mié', 'el miércoles', 'Wednesday'],
    ['jue', 'Jue', 'el jueves', 'Thursday'], ['vie', 'Vie', 'el viernes', 'Friday'], ['sab', 'Sáb', 'el sábado', 'Saturday'],
    ['dom', 'Dom', 'el domingo', 'Sunday'],
  ];
  // Datos por defecto de la tienda física mientras carga la curaduría.
  const VISIT = {
    address: 'Cra. 7 #23-65',
    city: 'Bogotá, Colombia',
    coords: '4.60968, -74.07029',
    hours: { lun: '9:00-19:00', mar: '9:00-19:00', mie: '9:00-19:00', jue: '9:00-19:00', vie: '9:00-19:00', sab: '10:00-18:00', dom: '10:00-18:00', fes: '10:00-18:00' },
  };

  // Festivos de Colombia (Ley Emiliani): fijos, corridos al lunes y los que dependen de la Pascua.
  const festivosCache = new Map<number, Set<string>>();
  // Calcula los festivos de un año.
  function festivosCO(year: number) {
    if (festivosCache.has(year)) return festivosCache.get(year)!;
    const utc = (m: number, d: number) => new Date(Date.UTC(year, m - 1, d));
    const plus = (date: Date, days: number) => new Date(date.getTime() + days * 864e5);
    const nextMonday = (date: Date) => plus(date, (8 - date.getUTCDay()) % 7);
    const a = year % 19;
    const b = Math.floor(year / 100);
    const c = year % 100;
    const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
    const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const easter = utc(Math.floor((h + l - 7 * m + 114) / 31), ((h + l - 7 * m + 114) % 31) + 1);
    const days = [
      utc(1, 1), utc(5, 1), utc(7, 20), utc(8, 7), utc(12, 8), utc(12, 25),
      ...[[1, 6], [3, 19], [6, 29], [8, 15], [10, 12], [11, 1], [11, 11]].map(([mm, dd]) => nextMonday(utc(mm, dd))),
      plus(easter, -3), plus(easter, -2),
      plus(easter, 43), plus(easter, 64), plus(easter, 71),
    ];
    const set = new Set(days.map((d) => d.toISOString().slice(0, 10)));
    festivosCache.set(year, set);
    return set;
  }
  const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  // Qué horario rige un día: el de festivos si lo es; si no, el de su día de la semana.
  function dayInfo(iso: string) {
    const date = new Date(`${iso}T12:00:00Z`);
    const idx = (date.getUTCDay() + 6) % 7;
    const festivo = festivosCO(date.getUTCFullYear()).has(iso);
    return { key: festivo ? 'fes' : DAYS[idx][0], idx, festivo };
  }
  // El próximo festivo desde hoy, para mostrarlo junto al horario.
  function nextFestivo(iso: string) {
    for (let i = 0; i < 370; i += 1) {
      const d = addDays(iso, i);
      if (dayInfo(d).festivo) return d;
    }
    return null;
  }
  const visitMap = {
    el: $('#sala-map'), map: null as Leaflet.Map | null, pin: null as Leaflet.Marker | null, loading: null as Promise<typeof Leaflet> | null,
  };
  ['#sala-route', '#sala-waze'].forEach((sel) => $(sel).addEventListener('click', () => unlock('cartografo')));

  const visit = (key: keyof typeof VISIT) => pick(`visita.${key}`) ?? VISIT[key];
  const clock = (min: number) => `${pad(Math.floor(min / 60) % 24)}:${pad(min % 60)}`;
  // Convierte «11:00-20:00» en minutos desde la medianoche; «cerrado» da null.
  function shift(value: unknown) {
    const m = /^(\d{1,2}):(\d{2}) ?[-–] ?(\d{1,2}):(\d{2})$/.exec(String(value ?? '').trim());
    if (!m) return null;
    const open = Number(m[1]) * 60 + Number(m[2]);
    let close = Number(m[3]) * 60 + Number(m[4]);
    if (close <= open) close += 24 * 60;
    return { open, close, label: `${clock(open)} – ${clock(close)}` };
  }
  // Lee las coordenadas del mapa.
  function coordsOf(value: unknown): [number, number] | null {
    const m = /^(-?\d{1,2}(?:\.\d+)?), ?(-?\d{1,3}(?:\.\d+)?)$/.exec(String(value ?? '').trim());
    return m ? [Number(m[1]), Number(m[2])] : null;
  }
  // Día, fecha y minuto actuales en Bogotá, se mire desde donde se mire.
  function bogotaNow() {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Bogota', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date()).map((p) => [p.type, p.value]));
    return {
      day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.weekday),
      date: `${parts.year}-${parts.month}-${parts.day}`,
      min: Number(parts.hour) * 60 + Number(parts.minute),
    };
  }

  // Abierto o cerrado ahora, y hasta qué hora.
  function renderVisitStatus() {
    const hours = visit('hours');
    const { date, min } = bogotaNow();
    const now = dayInfo(date);
    const today = shift(hours[now.key]);
    const yesterday = shift(hours[dayInfo(addDays(date, -1)).key]);
    let closesAt: number | null = null;
    if (today && min >= today.open && min < today.close) closesAt = today.close;
    else if (yesterday && min + 24 * 60 < yesterday.close) closesAt = yesterday.close;
    const tag = now.festivo ? ' · hoy es festivo' : '';
    let html = closesAt === null ? `<b>Cerrado</b>${tag || ' por ahora'}` : `<b>Abierto ahora</b>${tag} · cierra a las ${clock(closesAt)}`;
    for (let i = 0; i <= 7 && closesAt === null; i++) {
      const d = dayInfo(addDays(date, i));
      const next = shift(hours[d.key]);
      if (!next || (i === 0 && min >= next.open)) continue;
      const when = i === 0 ? 'hoy' : i === 1 ? 'mañana' : DAYS[d.idx][2];
      html = `<b>Cerrado</b>${tag} · abre ${when}${i > 0 && d.festivo ? ' (festivo)' : ''} a las ${clock(next.open)}`;
      break;
    }
    $('#sala-status').dataset.open = String(closesAt !== null);
    $('#sala-status-text').innerHTML = html;
    $$('[data-horario]').forEach((el) => { el.textContent = todayHours(); });
  }

  // El horario de hoy en corto, como «9–19 h».
  function todayHours() {
    const s = shift(visit('hours')[dayInfo(bogotaNow().date).key]);
    if (!s) return 'Cerrado';
    const short = (min: number) => `${Math.floor(min / 60) % 24}${min % 60 ? `:${pad(min % 60)}` : ''}`;
    return `${short(s.open)}–${short(s.close)} h`;
  }

  // Pinta la sección Visítanos.
  function renderVisit() {
    const hours = visit('hours');
    const address = visit('address');
    const city = visit('city');
    const place = `${address}, ${city}`;
    const ll = coordsOf(visit('coords'));
    const { day, date } = bogotaNow();
    const festivoHoy = dayInfo(date).festivo;

    const rows: HoursRow[] = [];
    DAYS.forEach(([key, short], i) => {
      const s = shift(hours[key]);
      const label = s?.label ?? 'Cerrado';
      const last = rows[rows.length - 1];
      if (last?.label === label) {
        last.to = short;
        last.days.push(i);
      } else {
        rows.push({ from: short, to: '', label, open: Boolean(s), days: [i] });
      }
    });
    const fes = shift(hours.fes);
    const proximo = nextFestivo(date);
    const proximoTxt = proximo
      ? new Date(`${proximo}T12:00:00Z`).toLocaleDateString('es-CO', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '')
      : '';
    rows.push({ from: 'Festivos', to: '', label: fes?.label ?? 'Cerrado', open: Boolean(fes), days: [], festivo: true, note: proximo === date ? 'hoy' : proximoTxt ? `próx. ${proximoTxt}` : '' });
    $('#sala-hours').innerHTML = rows.map((r) => {
      const today = r.festivo ? festivoHoy : !festivoHoy && r.days.includes(day);
      const cls = [r.open ? '' : 'is-closed', today ? 'is-today' : '', r.festivo ? 'is-festivo' : ''].join(' ').trim();
      const name = r.to ? `${r.from} – ${r.to}` : r.from;
      return `<li${cls ? ` class="${cls}"` : ''}${today ? ' aria-current="date"' : ''}><span>${name}${r.note ? ` <small>${r.note}</small>` : ''}</span><b>${r.label}</b></li>`;
    }).join('');

    $<HTMLAnchorElement>('#sala-route').href = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(place)}`;
    $('.plano__fallback')?.setAttribute('href', `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`);
    $('#sala-waze').hidden = !ll;
    visitMap.el.setAttribute('aria-label', `Mapa: Dream Zone en ${place}`);
    if (ll) {
      $<HTMLAnchorElement>('#sala-waze').href = `https://waze.com/ul?ll=${ll[0]},${ll[1]}&navigate=yes`;
      $('#sala-coords').textContent = `${Math.abs(ll[0]).toFixed(5)}° ${ll[0] < 0 ? 'S' : 'N'} · ${Math.abs(ll[1]).toFixed(5)}° ${ll[1] < 0 ? 'O' : 'E'}`;
      if (visitMap.map) {
        visitMap.pin!.setLatLng(ll);
        visitMap.map.setView(ll, visitMap.map.getZoom(), { animate: false });
      }
    }
    renderVisitStatus();

    const opening: { '@type': string; dayOfWeek: string[]; opens: string; closes: string }[] = [];
    DAYS.forEach(([key, , , dayOfWeek]) => {
      const s = shift(hours[key]);
      if (!s) return;
      const same = opening.find((o) => o.opens === clock(s.open) && o.closes === clock(s.close));
      if (same) same.dayOfWeek.push(dayOfWeek);
      else opening.push({ '@type': 'OpeningHoursSpecification', dayOfWeek: [dayOfWeek], opens: clock(s.open), closes: clock(s.close) });
    });
    const ld = $('#ld-store');
    if (ld) {
      ld.textContent = JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'Store',
        name: 'Dream Zone',
        address: { '@type': 'PostalAddress', streetAddress: address, addressLocality: city.split(',')[0].trim(), addressCountry: 'CO' },
        ...(ll ? { geo: { '@type': 'GeoCoordinates', latitude: ll[0], longitude: ll[1] } } : {}),
        openingHoursSpecification: opening,
      });
    }
  }

  // Carga Leaflet solo al acercarse a la sección del mapa.
  function loadLeaflet() {
    if (window.L) return Promise.resolve(window.L);
    visitMap.loading ??= new Promise<typeof Leaflet>((resolve, reject) => {
      const css = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: 'css/vendor/leaflet.css' });
      const js = Object.assign(document.createElement('script'), { src: 'js/vendor/leaflet.js' });
      const ready = (el: HTMLElement) => new Promise((ok, fail) => { el.onload = ok; el.onerror = fail; });
      Promise.all([ready(css), ready(js)]).then(() => resolve(window.L), (err) => {
        visitMap.loading = null;
        css.remove();
        js.remove();
        reject(err);
      });
      document.head.insertBefore(css, $('link[href="css/styles.css"]'));
      document.head.append(js);
    });
    return visitMap.loading;
  }

  // Monta el mapa con OpenStreetMap y el marcador de la tienda.
  async function mountMap() {
    if (visitMap.map || !coordsOf(visit('coords'))) return;
    let L: typeof Leaflet;
    try {
      L = await loadLeaflet();
    } catch {
      return;
    }
    const ll = coordsOf(visit('coords'));
    if (visitMap.map || !ll) return;
    visitMap.el.textContent = '';
    const motion = !reduceMotion.matches;
    const map = L.map(visitMap.el, {
      center: ll,
      zoom: 17,
      minZoom: 12,
      maxZoom: 19,
      zoomControl: false,
      attributionControl: false,
      scrollWheelZoom: false,
      dragging: !L.Browser.mobile,
      zoomAnimation: motion,
      fadeAnimation: motion,
      markerZoomAnimation: motion,
    });
    L.control.zoom({ position: 'bottomright', zoomInTitle: 'Acercar', zoomOutTitle: 'Alejar' }).addTo(map);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, className: 'plano__tiles' }).addTo(map);
    visitMap.pin = L.marker(ll, {
      icon: L.divIcon({
        className: 'pin',
        iconSize: [0, 0],
        html: '<span class="pin__logo"></span><span class="pin__stem"></span><span class="pin__dot"></span><span class="pin__label">Dream Zone</span>',
      }),
      keyboard: false,
      interactive: false,
    }).addTo(map);
    visitMap.map = map;

    const center = $('#sala-center');
    center.hidden = false;
    center.addEventListener('click', () => {
      const here = coordsOf(visit('coords'));
      if (here) map.setView(here, 17, { animate: motion });
    });
  }

  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      mountMap();
    }, { rootMargin: '600px 0px' });
    io.observe(visitMap.el);
  } else {
    mountMap();
  }

  // Contenido editable: textos, zonas y colores de la curaduría.
  function pick(path: string): any {
    return path.split('.').reduce<any>((obj, key) => (obj == null ? undefined : obj[key]), state.site);
  }
  // Texto de la curaduría o, si aún no carga, el texto original.
  function copy(path: string, fallback: string): string {
    const value = pick(path);
    return typeof value === 'string' && value ? value : fallback;
  }
  // *palabra* se vuelve énfasis; el texto se escapa antes.
  function rich(value: unknown, echo?: boolean) {
    return esc(value).replace(/\*([^*]+)\*/g, (_, w) => (echo ? `<em class="echo" data-text="${w}">${w}</em>` : `<em>${w}</em>`));
  }
  // Atributos seguros de un enlace de la curaduría.
  function linkAttrs(url: unknown) {
    const raw = String(url ?? '').trim().replace(/^(?:\/)?([a-z0-9-]+)\.html(?=$|[?#])/i, (_, page) => (page === 'index' ? '/' : `/${page}`));
    const href = /^(?:https?:\/\/|mailto:|tel:|#|\/)/i.test(raw) ? raw : '#';
    return /^https?:/i.test(href) ? `href="${esc(href)}" target="_blank" rel="noopener"` : `href="${esc(href)}"`;
  }
  // Redes con logo en el pie, reconocidas por la dirección del enlace.
  const NETWORKS: [string, RegExp][] = [
    ['instagram', /(?:^|\.)instagram\.com$/i],
    ['tiktok', /(?:^|\.)tiktok\.com$/i],
    ['whatsapp', /^(?:wa\.me|(?:[a-z]+\.)?whatsapp\.com)$/i],
  ];
  // Red social de un enlace, si es una conocida.
  function networkOf(url: unknown) {
    try {
      const { hostname } = new URL(String(url ?? '').trim());
      return NETWORKS.find(([, re]) => re.test(hostname))?.[0] ?? null;
    } catch {
      return null;
    }
  }
  // Enlace del pie con su logo si es una red.
  function footerLink(l: SiteLink) {
    const net = networkOf(l.url);
    if (!net) return `<a ${linkAttrs(l.url)}>${esc(l.label)}</a>`;
    return `<a class="social" data-net="${net}" ${linkAttrs(l.url)}><svg class="social__logo" aria-hidden="true"><use href="#s-${net}"/></svg>${esc(l.label)}</a>`;
  }

  // Aplica todo el contenido de la curaduría a la página.
  function applySite(next: SiteContent) {
    if (!next || typeof next !== 'object') return;
    state.site = next;
    document.title = copy('general.title', document.title);
    $('meta[name="description"]')?.setAttribute('content', copy('general.description', ''));

    $$('[data-cms]').forEach((el) => {
      const value = pick(el.dataset.cms!);
      if (typeof value !== 'string') return;
      if (el.dataset.rich) el.innerHTML = rich(value, el.dataset.rich === 'echo');
      else el.textContent = value;
    });
    $$<HTMLInputElement>('[data-cms-ph]').forEach((el) => {
      const value = pick(el.dataset.cmsPh!);
      if (typeof value === 'string') el.placeholder = value;
    });

    const zonas = ((pick('zonas.items') ?? []) as SiteZone[]).filter((z) => z?.label).map((z, i) => ({ ...z, key: z.key || `nueva-${i}` }));
    if (zonas.length) {
      zoneList = zonas;
      Object.keys(ZONES).forEach((key) => { delete ZONES[key]; });
      zoneList.forEach((z) => { ZONES[z.key] = z.label; });
      paintZoneTones();
      renderZones();
    }

    const facts: SiteContent['intro']['facts'] = pick('intro.facts');
    if (Array.isArray(facts)) {
      const tokens = (s: string) => esc(s).replace('{piezas}', '<span data-count="total">—</span>').replace('{zonas}', pad(zoneList.length))
        .replace('{horario}', `<span data-horario>${esc(todayHours())}</span>`);
      $('#facts').innerHTML = facts.map((f) => `<li><b>${tokens(f.value)}</b> ${tokens(f.label)}</li>`).join('');
      if (state.counts) renderCounts(state.counts.counts, state.counts.total);
    }


    const steps: string[] = pick('encargos.steps');
    if (Array.isArray(steps)) {
      $('#hunt-steps').innerHTML = steps.map((step, i) => `<li><span class="mono">${pad(i + 1)}</span>${esc(step)}</li>`).join('');
    }

    const columns: SiteContent['pie']['columns'] = pick('pie.columns');
    if (Array.isArray(columns)) {
      $('#footer-cols').innerHTML = columns.map((col) => `
        <nav aria-label="${esc(col.title)}"><p class="muted">${esc(col.title)}</p>${(col.links ?? []).map(footerLink).join('')}</nav>`).join('');
    }
    const legal = pick('pie.legal');
    const privacy = pick('pie.privacy');
    if (typeof legal === 'string') {
      $('#footer-legal').innerHTML = `${esc(legal)}${privacy?.label ? ` · <a class="link" ${linkAttrs(privacy.url)}>${esc(privacy.label)}</a>` : ''}`;
    }

    progress.applyCopy(next);
    renderVisit();

    if (state.dropsLoaded) renderDrops();
    if (listEl.getAttribute('aria-busy') === 'false') renderList();
    const current = findProduct(state.selectedId);
    if (current) renderViewer(current);
  }

  // Carga el contenido de la curaduría.
  async function loadSite() {
    try {
      const { site } = await api<SiteResponse>('/api/site');
      applySite(site);
    } catch {
    }
  }

  // Vista previa: el panel manda el borrador por postMessage, solo desde este mismo sitio.
  function previewScroll(target: string) {
    if (target === 'cart') {
      openCart();
      return;
    }
    closeCart();
    const el = $(target);
    if (el) window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.scrollY - 64), behavior: reduceMotion.matches ? 'auto' : 'smooth' });
  }
  if (PREVIEW) {
    let lastFocus: string | null = null;
    window.addEventListener('message', (e) => {
      if (e.origin !== window.location.origin || e.source !== window.parent || e.data?.type !== 'dz:site') return;
      applySite(e.data.site);
      if (e.data.focus && e.data.focus !== lastFocus) {
        lastFocus = e.data.focus;
        previewScroll(e.data.focus);
      }
    });
    document.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest<HTMLElement>('a[href]');
      if (a && !a.getAttribute('href')!.startsWith('#')) e.preventDefault();
    }, true);
  }

  // Saludo para quien abre la consola del navegador.
  console.log(
    '%c DZ %c Archivo de reliquias',
    'background:linear-gradient(100deg,#2E9BDA,#2B6CB4,#4A47A3);color:#fff;font:700 20px monospace;padding:4px 10px',
    'color:#EDEDEB;font:16px monospace;padding:4px 8px',
  );
  console.log('¿Inspeccionando el código? Eres de los nuestros.\nPrueba Ctrl/⌘ K en la página… o un viejo código de 10 teclas.');

  renderLadder();
  renderLadderNote();
  renderVisit();
  setInterval(renderVisitStatus, 60 * 1000);
  if (PREVIEW) window.parent.postMessage({ type: 'dz:preview-ready' }, window.location.origin);
  const loads = [PREVIEW ? null : loadSite(), loadCatalog(), loadDrops()];
  // Al llegar a una sección desde otra página, espera a que cargue el índice para no quedar corrida.
  const landing = !PREVIEW && /^#[\w-]+$/.test(window.location.hash) ? document.getElementById(window.location.hash.slice(1)) : null;
  if (landing) {
    let moved = false;
    const stop = () => { moved = true; };
    ['wheel', 'touchmove', 'keydown', 'pointerdown'].forEach((type) => window.addEventListener(type, stop, { once: true, passive: true }));
    Promise.allSettled(loads).then(() => requestAnimationFrame(() => { if (!moved) landing.scrollIntoView({ block: 'start' }); }));
  }
  loadCart();
  loadAccount();
  resumePayment();
  if (new Date().getHours() < 5) setTimeout(() => unlock('buho'), 1500);
})();
