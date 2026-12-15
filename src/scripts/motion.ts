// All page interactivity (~1 KB). Content never depends on it: without JS everything is visible.

// Play-once-on-view: adds .play (ball chips, skill bars, payment tick, SIX! splash).
const io = new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) { e.target.classList.add('play'); io.unobserve(e.target); }
}, { threshold: 0.45 });
document.querySelectorAll('[data-play]').forEach((el) => io.observe(el));

// Countdown to the first match (the HTML already has a build-time value).
const daysEl = document.querySelector<HTMLElement>('[data-days]');
if (daysEl?.dataset.start) {
  const days = Math.max(0, Math.ceil((Date.parse(daysEl.dataset.start) - Date.now()) / 864e5));
  daysEl.textContent = String(days);
  const label = document.querySelector('[data-days-label]');
  const d = daysEl.dataset; // labels come translated from the page
  if (label) label.textContent = days === 0 ? d.today! : days === 1 ? d.one! : d.many!;
}

// Ticker pause/play (WCAG 2.2.2: moving content needs a pause control).
document.querySelectorAll<HTMLButtonElement>('[data-pause]').forEach((b) => b.addEventListener('click', () => {
  const paused = b.getAttribute('aria-pressed') !== 'true';
  b.setAttribute('aria-pressed', String(paused));
  b.setAttribute('aria-label', (paused ? b.dataset.playLabel : b.dataset.pauseLabel) ?? '');
  b.parentElement?.classList.toggle('paused', paused);
}));

// Pointer effects only for mouse users who haven't asked for less motion.
if (matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference)').matches) {
  const rel = (el: HTMLElement, e: PointerEvent) => {
    const r = el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height };
  };

  // 3D tilt + holographic foil position
  document.querySelectorAll<HTMLElement>('[data-tilt]').forEach((el) => {
    el.addEventListener('pointermove', (e) => {
      const p = rel(el, e), x = p.x / p.w - 0.5, y = p.y / p.h - 0.5;
      el.style.setProperty('--ry', `${x * 20}deg`);
      el.style.setProperty('--rx', `${y * -20}deg`);
      el.style.setProperty('--hx', `${(x + 0.5) * 100}%`);
    });
    el.addEventListener('pointerleave', () => {
      el.style.setProperty('--ry', '0deg');
      el.style.setProperty('--rx', '0deg');
    });
  });

  // Cursor spotlight on cards
  document.querySelectorAll<HTMLElement>('[data-spotlight]').forEach((el) => el.addEventListener('pointermove', (e) => {
    const p = rel(el, e);
    el.style.setProperty('--mx', `${p.x}px`);
    el.style.setProperty('--my', `${p.y}px`);
  }));

  // Magnetic buttons
  document.querySelectorAll<HTMLElement>('[data-magnetic]').forEach((el) => {
    el.addEventListener('pointermove', (e) => {
      const p = rel(el, e);
      el.style.translate = `${(p.x - p.w / 2) * 0.22}px ${(p.y - p.h / 2) * 0.3}px`;
    });
    el.addEventListener('pointerleave', () => { el.style.translate = ''; });
  });
}
