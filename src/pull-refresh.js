// Pull to refresh, like a native app. An app opened from the iPhone home screen has no pull-to-refresh of
// its own, so pulling down at the top of a page did nothing. Pull past the line (a tick and a light tap
// tell you), let go, and `refresh()` runs while the ring spins.
// Ignored while a sheet is open, while typing, in horizontal scroll rows and with more than one finger.
const LINE = 74, MAX = 120;

export function installPullRefresh({refresh, enabled = () => true, tick = () => {}, done = () => {}}) {
  if (typeof window === 'undefined' || window.__pullRefresh) return;
  window.__pullRefresh = true;
  const ring = document.createElement('div');
  ring.className = 'ptr'; ring.setAttribute('aria-hidden', 'true');
  ring.innerHTML = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" pathLength="100"/><path d="M12 7v7m-3-3 3 3 3-3"/></svg>';
  document.body.appendChild(ring);
  const style = document.createElement('style');
  style.textContent = `.ptr{position:fixed;left:50%;top:calc(env(safe-area-inset-top) + 66px);z-index:60;width:38px;height:38px;margin-left:-19px;border-radius:50%;background:var(--surface,#1e292b);border:1px solid var(--line,#2a3739);box-shadow:0 8px 24px #0006;display:grid;place-items:center;opacity:0;transform:translateY(-60px) scale(.6);pointer-events:none;color:var(--mint,#c6e7df)}.ptr svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}.ptr circle{stroke-dasharray:var(--p,0) 100;transform:rotate(-90deg);transform-origin:center;opacity:.9}.ptr path{transition:transform .2s ease;transform-origin:center}.ptr.armed path{transform:rotate(180deg)}.ptr.spinning{transition:transform .25s ease,opacity .2s}.ptr.spinning svg{animation:ptr-spin .8s linear infinite}.ptr.spinning circle{stroke-dasharray:28 100}.ptr.spinning path{opacity:0}.ptr.back{transition:transform .3s ease,opacity .25s}@keyframes ptr-spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.ptr.spinning svg{animation-duration:2s}}`;
  document.head.appendChild(style);

  let startY = 0, startX = 0, pull = 0, active = false, armed = false, busy = false;
  const show = d => { const p = Math.min(1, d / LINE); ring.style.opacity = String(Math.min(1, d / 30)); ring.style.transform = `translateY(${Math.min(d, MAX) * .55 - 20}px) scale(${.6 + .4 * p})`; ring.style.setProperty('--p', String(Math.round(p * 100))); };
  const reset = () => { ring.className = 'ptr back'; ring.style.opacity = '0'; ring.style.transform = 'translateY(-60px) scale(.6)'; setTimeout(() => { if (!busy) ring.className = 'ptr'; }, 320); };
  const blocked = target => document.querySelector('.modal-overlay') || target.closest?.('input,textarea,select,[contenteditable],.chips,.tabs,.mg,.set-swipe,.week-row') || !enabled();

  window.addEventListener('touchstart', e => {
    if (busy || e.touches.length !== 1 || window.scrollY > 0 || blocked(e.target)) { active = false; return; }
    active = true; armed = false; pull = 0; startY = e.touches[0].clientY; startX = e.touches[0].clientX; ring.className = 'ptr';
  }, {passive: true});
  window.addEventListener('touchmove', e => {
    if (!active) return;
    const dy = e.touches[0].clientY - startY, dx = Math.abs(e.touches[0].clientX - startX);
    if (dy <= 0 || window.scrollY > 0 || dx > dy) { if (pull) reset(); active = pull > 0 && dy > 0; pull = 0; return; }
    pull = dy * .6; show(pull);
    if (!armed && pull >= LINE) { armed = true; ring.classList.add('armed'); tick(); }
    else if (armed && pull < LINE) { armed = false; ring.classList.remove('armed'); }
  }, {passive: true});
  const end = async () => {
    if (!active) return; active = false;
    if (!armed) { if (pull) reset(); pull = 0; return; }
    busy = true; ring.className = 'ptr spinning'; ring.style.opacity = '1'; ring.style.transform = 'translateY(22px) scale(1)';
    try { await refresh(); done(true); } catch { done(false); } finally { busy = false; armed = false; pull = 0; reset(); }
  };
  window.addEventListener('touchend', end, {passive: true});
  window.addEventListener('touchcancel', () => { if (active) { active = false; reset(); } }, {passive: true});
}
