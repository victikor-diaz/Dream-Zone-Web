(() => {
  'use strict';

  const $$ = (sel) => Array.from(document.querySelectorAll(sel));
  const UNSET = /^por definir$/i;
  const fill = (key, value) => $$(`[data-p="${key}"]`).forEach((el) => { el.textContent = value; });
  const given = (value) => {
    const s = String(value ?? '').trim();
    return s && !UNSET.test(s) ? s : '';
  };

  function apply(site) {
    const p = site?.privacidad ?? {};
    const v = site?.visita ?? {};
    ['owner', 'email', 'phone', 'billing'].forEach((key) => { if (given(p[key])) fill(key, given(p[key])); });
    if (given(p.email)) $$('[data-p-href="email"]').forEach((a) => { a.href = `mailto:${given(p.email)}`; });
    if (v.address) fill('address', v.address);
    if (v.city) fill('city', v.city);
    const idDoc = given(p.idDoc);
    $$('[data-p-row="idDoc"]').forEach((row) => { row.hidden = !idDoc; });
    if (idDoc) fill('idDoc', idDoc);
  }

  fetch('/api/site', { headers: { Accept: 'application/json' } })
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => { if (data?.site) apply(data.site); })
    .catch(() => {   });

  const links = $$('.legal__toc a');
  const sections = links.map((a) => document.getElementById(a.getAttribute('href').slice(1)));
  if (!links.length || sections.some((s) => !s)) return;
  let picked = null;
  let queued = false;
  function mark() {
    queued = false;
    let current = null;
    if (picked && picked.getBoundingClientRect().top < window.innerHeight) current = picked;
    else if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) current = sections[sections.length - 1];
    else sections.forEach((s) => { if (s.getBoundingClientRect().top <= window.innerHeight / 3) current = s; });
    links.forEach((a, i) => {
      if (sections[i] === current) a.setAttribute('aria-current', 'true');
      else a.removeAttribute('aria-current');
    });
  }
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(mark); } };
  links.forEach((a, i) => a.addEventListener('click', () => { picked = sections[i]; queue(); }));
  ['wheel', 'touchstart', 'keydown'].forEach((type) => window.addEventListener(type, () => { picked = null; }, { passive: true }));
  window.addEventListener('scroll', queue, { passive: true });
  window.addEventListener('resize', queue);
  mark();
})();
