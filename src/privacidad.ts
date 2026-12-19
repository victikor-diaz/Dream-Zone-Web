// Página de privacidad: llena los datos del responsable desde la curaduría y marca en el índice la sección que se lee.
import type { SiteContent, SiteResponse } from '../lib/types.ts';

(() => {
  'use strict';

  const $$ = <T extends HTMLElement = HTMLElement>(sel: string) => Array.from(document.querySelectorAll<T>(sel));
  const UNSET = /^por definir$/i;
  // Pone un dato en todos los lugares de la página que lo muestran.
  const fill = (key: string, value: string) => $$(`[data-p="${key}"]`).forEach((el) => { el.textContent = value; });
  // Devuelve el dato si ya está definido; «por definir» cuenta como vacío.
  const given = (value: unknown) => {
    const s = String(value ?? '').trim();
    return s && !UNSET.test(s) ? s : '';
  };

  // Llena los datos del responsable y oculta las líneas que no tienen dato.
  function apply(site: SiteContent) {
    const p: Partial<SiteContent['privacidad']> = site?.privacidad ?? {};
    const v: Partial<SiteContent['visita']> = site?.visita ?? {};
    (['owner', 'email', 'phone', 'billing'] as const).forEach((key) => { if (given(p[key])) fill(key, given(p[key])); });
    if (given(p.email)) $$<HTMLAnchorElement>('[data-p-href="email"]').forEach((a) => { a.href = `mailto:${given(p.email)}`; });
    if (v.address) fill('address', v.address);
    if (v.city) fill('city', v.city);
    const idDoc = given(p.idDoc);
    $$('[data-p-row="idDoc"]').forEach((row) => { row.hidden = !idDoc; });
    if (idDoc) fill('idDoc', idDoc);
  }

  fetch('/api/site', { headers: { Accept: 'application/json' } })
    .then((res) => (res.ok ? res.json() : null))
    .then((data: SiteResponse | null) => { if (data?.site) apply(data.site); })
    .catch(() => {   });

  // El índice marca la sección que se está leyendo.
  const links = $$('.legal__toc a');
  const sections = links.map((a) => document.getElementById(a.getAttribute('href')!.slice(1))!);
  if (!links.length || sections.some((s) => !s)) return;
  let picked: HTMLElement | null = null;
  let queued = false;
  // Marca la última sección cuyo inicio ya pasó el primer tercio de la pantalla.
  function mark() {
    queued = false;
    let current: HTMLElement | null = null;
    if (picked && picked.getBoundingClientRect().top < window.innerHeight) current = picked;
    else if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) current = sections[sections.length - 1];
    else sections.forEach((s) => { if (s.getBoundingClientRect().top <= window.innerHeight / 3) current = s; });
    links.forEach((a, i) => {
      if (sections[i] === current) a.setAttribute('aria-current', 'true');
      else a.removeAttribute('aria-current');
    });
  }
  // Agrupa los avisos del scroll en uno por cuadro.
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(mark); } };
  links.forEach((a, i) => a.addEventListener('click', () => { picked = sections[i]; queue(); }));
  ['wheel', 'touchstart', 'keydown'].forEach((type) => window.addEventListener(type, () => { picked = null; }, { passive: true }));
  window.addEventListener('scroll', queue, { passive: true });
  window.addEventListener('resize', queue);
  mark();
})();
