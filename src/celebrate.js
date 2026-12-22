// The feel layer: what you see and hear when you do something. A check-in pops and sends its XP
// flying, progress bars fill instead of jumping, numbers count up, a perfect day bursts, and a new
// level or character form gets its own full-screen moment.
//
// app.js redraws the whole page on every change, so CSS transitions alone never play. `before()`
// remembers bar widths, counters and playing videos, and `after()` animates from those values to
// the new ones once the page has been redrawn. The CSS lives here and is injected once.
import * as sfx from './sfx.js';

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const fmt = n => new Intl.NumberFormat('sv-SE').format(Math.round(n));
const cssEscape = s => globalThis.CSS?.escape ? globalThis.CSS.escape(s) : String(s).replace(/["\\]/g, '\\$&');
let queued = [];

// ---------- redraw hooks ----------
// Values are read as they look right now, so a second redraw in the middle of an animation (the cloud
// save redraws once more) continues from there instead of jumping to the end.
export function before(view) {
  const live = s => { const w = s.getBoundingClientRect().width, p = s.parentElement.getBoundingClientRect().width; return p > 0 ? `${(w / p * 100).toFixed(2)}%` : s.style.width; };
  const bars = [...document.querySelectorAll('#view .bar>span')].map(s => s.style.transition ? live(s) : s.style.width);
  const counts = new Map([...document.querySelectorAll('[data-count-key]')].map(e => [e.dataset.countKey, Number(e.dataset.live ?? e.dataset.count)]));
  const videos = new Map([...document.querySelectorAll('#app video')].map(v => [v.getAttribute('src'), v]));
  return {view, bars, counts, videos};
}
export function after(snap, view) {
  if (!snap) return;
  const same = snap.view === view;
  // Keep a looping character video playing instead of restarting it on every redraw.
  for (const v of document.querySelectorAll('#app video')) {
    const old = snap.videos.get(v.getAttribute('src'));
    if (old && old !== v) { v.replaceWith(old); old.play?.().catch(() => {}); }
  }
  if (!reduced()) { fillBars(snap.bars, same); countUp(snap.counts, same); }
  edges();
  const jobs = queued; queued = [];
  for (const job of jobs) job();
  const now = performance.now();
  stickies = stickies.filter(s => now < s.until);
  for (const s of stickies) s.fn(now - s.from);
}
// Bars grow from where they were (or from zero when a view opens) to their new width. Right after a
// level-up a bar that got shorter first fills to the end, then starts over from zero.
// While the level-up moment is open the bar waits full, and starts over once it closes, where it is seen.
let wrapUntil = 0;
export const wrapBars = () => { wrapUntil = performance.now() + 1600; };
const overlayOpen = () => !!document.querySelector('.fx-level');
const whenClear = fn => { const t0 = performance.now(); (function wait() { if (overlayOpen() && performance.now() - t0 < 60000) setTimeout(wait, 150); else fn(); })(); };
function fillBars(prev, same) {
  const spans = [...document.querySelectorAll('#view .bar>span')], moves = [], wrap = performance.now() < wrapUntil || overlayOpen();
  spans.forEach((s, i) => {
    const to = s.style.width, from = same ? prev[i] : '0%';
    if (from == null || from === to || !to) return;
    s.style.transition = 'none'; s.style.width = from;
    moves.push([s, to, same ? 0 : Math.min(i, 8) * 35, same && wrap && parseFloat(to) < parseFloat(from)]);
  });
  if (!moves.length) return;
  void document.body.offsetWidth;
  const ease = 'cubic-bezier(.22,1,.36,1)';
  for (const [s, to, delay, wrapped] of moves) {
    const settle = () => s.addEventListener('transitionend', () => { s.style.transition = ''; }, {once: true});
    if (!wrapped) { s.style.transition = `width ${same ? .55 : .8}s ${ease} ${delay}ms`; s.style.width = to; settle(); continue; }
    const restart = () => { s.style.transition = 'none'; s.style.width = '0%'; void s.offsetWidth; s.style.transition = `width .6s ${ease} 60ms`; s.style.width = to; settle(); };
    if (parseFloat(s.style.width) >= 99.5) { whenClear(restart); continue; }
    s.style.transition = 'width .35s ease-in'; s.style.width = '100%';
    s.addEventListener('transitionend', () => whenClear(restart), {once: true});
  }
}
// Numbers marked with data-count-key / data-count count up from their last value.
function countUp(prev, same) {
  if (!same) return;
  for (const el of document.querySelectorAll('[data-count-key]')) {
    const from = prev.get(el.dataset.countKey), to = Number(el.dataset.count), suffix = el.dataset.countSuffix || '';
    if (from == null || !Number.isFinite(from) || !Number.isFinite(to) || from === to) continue;
    const start = performance.now(), dur = 650;
    const step = now => {
      const k = Math.min(1, (now - start) / dur), e = 1 - (1 - k) ** 3;
      const v = from + (to - from) * e; el.textContent = fmt(v) + suffix; el.dataset.live = k < 1 ? v : to;
      if (k < 1 && el.isConnected) requestAnimationFrame(step);
    };
    el.textContent = fmt(from) + suffix; requestAnimationFrame(step);
  }
}
// Rows that scroll sideways (tabs, chips, the skill tree) fade at the edge that has more to show.
export function edges() {
  for (const el of document.querySelectorAll('.sk-map-wrap,.tabs,.chips,.fitness-tabs,.char-forms-row')) {
    const update = () => { const max = el.scrollWidth - el.clientWidth; el.classList.toggle('fade-l', el.scrollLeft > 4); el.classList.toggle('fade-r', max > 4 && el.scrollLeft < max - 4); };
    // A freshly drawn row keeps its chosen tab or chip in view (the last tabs used to sit cut off at the edge).
    const on = el.scrollWidth > el.clientWidth && el.querySelector('.active,[aria-selected="true"]'), id = on ? on.dataset.action || on.textContent : '';
    if (on && el.dataset.shown !== id) {
      el.dataset.shown = id;
      const reveal = () => { const r = on.getBoundingClientRect(), b = el.getBoundingClientRect(); if (r.right > b.right - 24 || r.left < b.left) el.scrollLeft += (r.left - b.left) - (b.width - r.width) / 2; };
      reveal(); setTimeout(reveal, 90); // again once the translated (often longer) labels are in place
    }
    update();
    if (!el.dataset.fades) { el.dataset.fades = '1'; el.addEventListener('scroll', update, {passive: true}); }
  }
}
// Runs once after the next redraw.
export const next = job => queued.push(job);
// Runs after every redraw for `ms` milliseconds, with the time since it started, so an animation
// survives a second redraw (a cloud save, a feed refresh) by continuing where it was.
let stickies = [];
export const sticky = (fn, ms) => { const from = performance.now(); stickies.push({fn, from, until: from + ms}); };

// ---------- check-in ----------
// Sound and haptic now; the pop, ring and flying XP after the redraw that shows the check.
// `more`: a partial log that moved forward (soft pop); not done and not more: taken back.
export function checkIn({id, late = false, done, more = false, step = 0, gain = 0, stat = ''}) {
  if (!done) { sfx.play(more ? 'pop' : 'untick', {step: 0, soft: true}); sfx.haptic('light'); return; }
  sfx.play('pop', {step}); sfx.haptic('medium');
  if (reduced()) return;
  let floated = false;
  sticky(elapsed => {
    const btn = document.querySelector(`[data-action="${late ? 'late' : 'habit'}:${cssEscape(id)}"]`);
    if (!btn || btn.classList.contains('fx-pop')) return;
    const row = btn.closest('.habit-row'), delay = `-${Math.round(elapsed)}ms`;
    btn.classList.add('fx-pop'); btn.style.animationDelay = delay;
    if (row) { row.classList.add('fx-row-done'); row.style.animationDelay = delay; }
    const ring = document.createElement('i'); ring.className = 'fx-ring'; ring.setAttribute('aria-hidden', 'true'); ring.style.animationDelay = delay; btn.appendChild(ring);
    // Gone when it has faded: left in place it made the page a few pixels wider than the screen.
    ring.addEventListener('animationend', () => ring.remove()); setTimeout(() => ring.remove(), 1200);
    if (!floated) { floated = true; const label = gain > 0 ? `+${fmt(gain)} XP` : stat ? `+ ${stat}` : ''; if (label) floatText(btn, label, gain > 0 ? 'xp' : 'stat'); }
  }, 850);
}
// A small label that rises from an element and fades, like "+40 XP".
export function floatText(el, text, kind = 'xp') {
  if (reduced() || !el?.getBoundingClientRect) return;
  const r = el.getBoundingClientRect(), f = document.createElement('span');
  f.className = 'fx-float fx-float-' + kind; f.setAttribute('aria-hidden', 'true');
  // Separate text nodes, so a word like a category name is translated on its own.
  for (const part of String(text).split(/(?<=^\+ )/)) f.appendChild(document.createTextNode(part));
  f.style.left = (r.left + r.width / 2) + 'px'; f.style.top = (r.top - 4) + 'px';
  document.body.appendChild(f); setTimeout(() => f.remove(), 1300);
}

// ---------- confetti ----------
const COLORS = ['#c6e7df', '#e0c799', '#a7bcfa', '#f3acc4', '#88d3cf', '#ffca84'];
// `ring`: the pieces start on a circle of that radius, so whatever sits at the centre stays readable.
export function confetti(host = document.body, {n = 34, x = '50%', y = '38%', spread = 1, ring = 0} = {}) {
  if (reduced()) return;
  const box = document.createElement('div'); box.className = 'fx-confetti'; box.setAttribute('aria-hidden', 'true');
  box.style.left = x; box.style.top = y;
  box.innerHTML = Array.from({length: n}, (_, i) => {
    const a = (i / n) * Math.PI * 2 + Math.random() * .4, d = (90 + Math.random() * 120) * spread;
    return `<i style="${ring ? `margin:${Math.round(Math.sin(a) * ring * .7)}px 0 0 ${Math.round(Math.cos(a) * ring)}px;` : ''}--x:${Math.round(Math.cos(a) * d)}px;--y:${Math.round(Math.sin(a) * d * .7 - 60)}px;--r:${Math.round(Math.random() * 720 - 360)}deg;--d:${Math.round(Math.random() * 120)}ms;background:${COLORS[i % COLORS.length]};${i % 3 ? '' : 'border-radius:50%;width:7px;height:7px'}"></i>`;
  }).join('');
  host.appendChild(box); setTimeout(() => box.remove(), 2200);
}

// ---------- perfect day ----------
export function perfectDay(text = 'Alla dagens vanor är klara.') {
  sfx.play('perfect', {}, .18); sfx.haptic('success');
  const b = document.createElement('div'); b.className = 'fx-banner'; b.setAttribute('role', 'status');
  b.innerHTML = `<span class="fx-banner-icon" aria-hidden="true">✦</span><span><b>Perfekt dag</b><small>${esc(text)}</small></span>`;
  document.body.appendChild(b); confetti(document.body, {n: 28, y: '64px', spread: .8});
  setTimeout(() => { b.classList.add('leaving'); setTimeout(() => b.remove(), 400); }, 3200);
}

// A new achievement gets the same banner, with the unlock sound. It waits for a level-up or another banner.
export function badge(name, text, tries = 0) {
  if (document.querySelector('.fx-level,.fx-banner')) { if (tries < 40) setTimeout(() => badge(name, text, tries + 1), 700); return; }
  sfx.play('unlock'); sfx.haptic('success');
  const b = document.createElement('div'); b.className = 'fx-banner fx-badge'; b.setAttribute('role', 'status');
  b.innerHTML = `<span class="fx-banner-icon" aria-hidden="true">✧</span><span><b>Ny bedrift</b><small>${esc(name)}</small><small>${esc(text)}</small></span>`;
  document.body.appendChild(b); confetti(document.body, {n: 20, y: '64px', spread: .7});
  setTimeout(() => { b.classList.add('leaving'); setTimeout(() => b.remove(), 400); }, 3400);
}

// ---------- level up ----------
// opts: {from, to, art (new form markup), oldArt (previous form markup when the form changed),
// form (form name), nextAt (level of the next form or null), name (character name)}
let levelOpen = false;
// `claim`: {label, run} adds a way straight to a reward that the new level opened.
export function levelUp({from, to, art = '', oldArt = '', form = '', nextAt = null, name = '', claim = null}) {
  if (levelOpen || !(to > from)) return;
  levelOpen = true;
  const evolved = !!oldArt;
  sfx.play(evolved ? 'evolve' : 'level'); sfx.haptic(evolved ? 'heavy' : 'success');
  const el = document.createElement('div');
  el.className = 'fx-level' + (evolved ? ' evolved' : ''); el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-labelledby', 'fx-level-title');
  el.innerHTML = `<div class="fx-level-rays" aria-hidden="true"></div><div class="fx-level-card">
    <span class="fx-level-eyebrow">${evolved ? 'NY FORM UPPLÅST' : 'NY NIVÅ'}</span>
    <div class="fx-level-art">${evolved ? `<div class="fx-art-old">${oldArt}</div>${/hero-photo|<video|<img/i.test(oldArt + art) ? '' : '<i class="fx-flash" aria-hidden="true"></i>'}` : ''}<div class="fx-art-new">${art}</div></div>
    <h2 id="fx-level-title"><small>Level</small> <b class="fx-level-num">${from}</b></h2>
    ${form ? `<p class="fx-level-form later">${esc(name ? name + ' · ' : '')}${esc(form)}</p>` : ''}
    <p class="fx-level-sub">${evolved ? 'Din karaktär har tagit nästa form. Allt du gjort syns nu.' : nextAt ? `Nästa form vid level ${nextAt}.` : 'Din karaktär växer med dig.'}</p>
    ${claim ? `<button class="btn full fx-level-claim" type="button">${esc(claim.label)}</button>` : ''}
    <button class="btn ${claim ? 'ghost' : ''} full fx-level-go" type="button">Fortsätt</button></div>`;
  document.body.appendChild(el);
  const num = el.querySelector('.fx-level-num'), go = el.querySelector('.fx-level-go');
  const delay = evolved ? 1100 : 380;
  // Confetti bursts from the new level number, not over the character's face.
  // The new number and the form name arrive together; the confetti starts on a ring around the number, so it stays readable.
  setTimeout(() => { num.textContent = to; num.classList.add('bump'); el.querySelector('.fx-level-form')?.classList.add('shown'); const r = num.getBoundingClientRect(); confetti(el, {n: evolved ? 46 : 34, ring: 46, x: r.width ? r.left + r.width / 2 + 'px' : '50%', y: r.height ? r.top + r.height / 2 + 'px' : '60%'}); }, reduced() ? 0 : delay);
  let closable = false; setTimeout(() => { closable = true; }, 500);
  const close = () => {
    if (!closable || !el.isConnected) return;
    el.classList.add('leaving'); document.removeEventListener('keydown', key);
    setTimeout(() => { el.remove(); levelOpen = false; }, 280);
  };
  const key = e => { if (e.key === 'Escape' || e.key === 'Enter') close(); };
  go.addEventListener('click', e => { e.stopPropagation(); close(); });
  el.querySelector('.fx-level-claim')?.addEventListener('click', e => { e.stopPropagation(); if (!closable) return; close(); claim.run(); });
  el.addEventListener('click', e => { if (e.target === el || e.target.classList.contains('fx-level-rays')) close(); });
  document.addEventListener('keydown', key);
  requestAnimationFrame(() => (el.querySelector('.fx-level-claim') || go).focus({preventScroll: true}));
}

// Closes the level-up moment at once (its save was rolled back, so the level did not happen).
export function closeLevel() {
  const el = document.querySelector('.fx-level'); if (!el) return;
  el.classList.add('leaving'); setTimeout(() => { el.remove(); levelOpen = false; }, 280);
}

// A workout or skill unlock reward: sound only (the summary sheet shows the details).
export const reward = ({prs = 0, unlocked = 0} = {}) => {
  sfx.play('save'); sfx.haptic('success');
  if (prs) sfx.play('pr', {}, .55);
  if (unlocked) sfx.play('unlock', {}, prs ? 1 : .6);
  // A record or a new skill level bursts from the trophy on the summary sheet.
  if (prs || unlocked) requestAnimationFrame(() => {
    const b = document.querySelector('.sp-sum-burst')?.getBoundingClientRect();
    if (b) confetti(document.body, {n: 26, x: b.left + b.width / 2 + 'px', y: b.top + b.height / 2 + 'px', spread: .7});
  });
};

// ---------- styles ----------
const STYLES = `
.fx-pop{animation:fx-pop .5s cubic-bezier(.3,1.6,.5,1);position:relative}
@keyframes fx-pop{0%{transform:scale(.82)}45%{transform:scale(1.16)}100%{transform:scale(1)}}
.fx-ring{position:absolute;inset:-3px;border-radius:50%;border:2px solid var(--cat,var(--mint));pointer-events:none;animation:fx-ring .7s cubic-bezier(.2,.8,.3,1) forwards}
@keyframes fx-ring{0%{opacity:.9;transform:scale(.7)}100%{opacity:0;transform:scale(2.1)}}
.habit-row.fx-row-done{animation:fx-row .8s ease-out}
@keyframes fx-row{0%{box-shadow:inset 0 0 0 999px color-mix(in srgb,var(--cat,#c6e7df) 16%,transparent)}100%{box-shadow:inset 0 0 0 999px transparent}}
.fx-float{position:fixed;z-index:1500;transform:translate(-50%,-50%);pointer-events:none;font-weight:700;font-size:13px;letter-spacing:.02em;white-space:nowrap;padding:4px 9px;border-radius:999px;animation:fx-float 1.25s cubic-bezier(.2,.8,.3,1) forwards}
.fx-float-xp{color:#1c2a22;background:linear-gradient(135deg,#f3dfb0,#e0c799);box-shadow:0 6px 18px #e0c79940}
.fx-float-stat{color:#16302a;background:var(--mint);box-shadow:0 6px 18px #c6e7df33}
@keyframes fx-float{0%{opacity:0;transform:translate(-50%,-30%) scale(.7)}18%{opacity:1;transform:translate(-50%,-110%) scale(1.06)}70%{opacity:1;transform:translate(-50%,-190%) scale(1)}100%{opacity:0;transform:translate(-50%,-250%) scale(.96)}}
.fx-confetti{position:fixed;z-index:2100;pointer-events:none;width:0;height:0}
.fx-level .fx-confetti{position:absolute}
.fx-confetti i{position:absolute;width:7px;height:11px;border-radius:2px;opacity:0;animation:fx-confetti 1.7s var(--d) cubic-bezier(.15,.7,.3,1) forwards}
@keyframes fx-confetti{0%{opacity:1;transform:translate(0,0) rotate(0)}70%{opacity:1}100%{opacity:0;transform:translate(var(--x),calc(var(--y) + 240px)) rotate(var(--r))}}
.fx-banner{position:fixed;z-index:1600;left:50%;top:calc(env(safe-area-inset-top,0px) + 14px);transform:translateX(-50%);display:flex;align-items:center;gap:12px;min-width:min(340px,calc(100vw - 32px));padding:13px 18px;border-radius:18px;background:linear-gradient(135deg,#29453d,#1d302d);border:1px solid #e0c79955;box-shadow:0 16px 40px #0008;color:var(--text);animation:fx-banner-in .55s cubic-bezier(.2,1.3,.4,1) both}
.fx-banner.leaving{animation:fx-banner-out .35s ease-in forwards}
.fx-banner-icon{display:grid;place-items:center;width:34px;height:34px;border-radius:50%;background:radial-gradient(circle,#f3dfb0,#e0c799);color:#2a2414;font-size:17px;flex:none;animation:fx-spin-in .8s cubic-bezier(.2,1.2,.4,1)}
.fx-banner b{display:block;font-size:14px}.fx-banner small{display:block;color:var(--muted);font-size:12px;margin-top:2px}
.fx-badge small:first-of-type{color:var(--text);font-weight:600}
@keyframes fx-banner-in{from{opacity:0;transform:translate(-50%,-24px) scale(.92)}to{opacity:1;transform:translate(-50%,0) scale(1)}}
@keyframes fx-banner-out{to{opacity:0;transform:translate(-50%,-16px) scale(.96)}}
@keyframes fx-spin-in{from{transform:rotate(-180deg) scale(.3)}to{transform:none}}
.fx-level{position:fixed;inset:0;z-index:2000;display:grid;place-items:center;padding:24px;overflow:hidden;background:radial-gradient(110% 75% at 50% 38%,#2a4a42f2 0%,#132022f7 55%,#0b1112fa 100%);animation:fx-fade .35s ease both;-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px)}
.fx-level.leaving{animation:fx-fade-out .28s ease forwards}
@keyframes fx-fade{from{opacity:0}to{opacity:1}}@keyframes fx-fade-out{to{opacity:0}}
.fx-level-rays{position:absolute;left:50%;top:38%;width:180vmax;height:180vmax;margin:-90vmax 0 0 -90vmax;background:repeating-conic-gradient(from 0deg,#c6e7df12 0 7deg,transparent 7deg 18deg);-webkit-mask:radial-gradient(circle,#000 0 10%,transparent 38%);mask:radial-gradient(circle,#000 0 10%,transparent 38%);animation:fx-spin 24s linear infinite}
.fx-level.evolved .fx-level-rays{background:repeating-conic-gradient(from 0deg,#e0c79918 0 7deg,transparent 7deg 18deg)}
@keyframes fx-spin{to{transform:rotate(360deg)}}
.fx-level-card{position:relative;width:min(360px,100%);text-align:center;animation:fx-rise .6s cubic-bezier(.2,1.1,.4,1) .05s both}
@keyframes fx-rise{from{opacity:0;transform:translateY(26px) scale(.96)}to{opacity:1;transform:none}}
.fx-level-eyebrow{display:inline-block;font-size:11px;font-weight:700;letter-spacing:.24em;color:#2a2414;background:linear-gradient(135deg,#f3dfb0,#e0c799);padding:6px 12px;border-radius:999px}
.fx-level-art{position:relative;height:250px;margin:14px auto 4px;display:grid;place-items:center}
.fx-level-art>div{grid-area:1/1;width:100%;display:grid;place-items:center}
.fx-level-art .character{height:240px!important;margin:0!important;filter:drop-shadow(0 0 28px #c6e7df40)}
.fx-art-new{animation:fx-art-in .7s cubic-bezier(.2,1.2,.4,1) .1s both}
@keyframes fx-art-in{from{opacity:0;transform:scale(.86)}to{opacity:1;transform:none}}
.evolved .fx-art-old{animation:fx-art-out .9s ease-in .15s forwards}
.evolved .fx-art-new{animation:fx-art-evolve 1.1s cubic-bezier(.2,1.1,.4,1) .75s both}
@keyframes fx-art-out{0%{opacity:1;filter:none;transform:none}70%{opacity:1;filter:brightness(3) blur(2px);transform:scale(1.04)}100%{opacity:0;filter:brightness(5) blur(8px);transform:scale(1.1)}}
@keyframes fx-art-evolve{0%{opacity:0;filter:brightness(4) blur(10px);transform:scale(1.12)}60%{opacity:1;filter:brightness(1.4) blur(0)}100%{opacity:1;filter:none;transform:none}}
.fx-flash{position:absolute;left:50%;top:50%;width:40px;height:40px;margin:-20px;border-radius:50%;background:radial-gradient(circle,#fff 0,#f3dfb0aa 35%,transparent 70%);opacity:0;animation:fx-flash 1s ease-out .55s}
@keyframes fx-flash{0%{opacity:0;transform:scale(.2)}35%{opacity:1;transform:scale(6)}100%{opacity:0;transform:scale(11)}}
.fx-level h2{margin:6px 0 0;font-size:54px;line-height:1;font-weight:700;letter-spacing:-.02em}
.fx-level h2 small{display:block;font-size:12px;letter-spacing:.3em;text-transform:uppercase;color:var(--muted);font-weight:600;margin-bottom:6px}
.fx-level-num{display:inline-block}.fx-level-num.bump{animation:fx-bump .6s cubic-bezier(.3,1.6,.5,1);color:var(--gold)}
@keyframes fx-bump{0%{transform:scale(.6);opacity:.3}50%{transform:scale(1.25)}100%{transform:scale(1);opacity:1}}
.fx-level-form{margin:10px 0 0;font-size:17px;font-weight:600;color:var(--mint)}
.fx-level-form.later{opacity:0;transform:translateY(6px);transition:opacity .45s ease,transform .45s ease}.fx-level-form.later.shown{opacity:1;transform:none}
.fx-level-sub{margin:8px auto 20px;max-width:280px;color:var(--muted);font-size:13px;line-height:1.6}
.fx-level-go{min-height:48px}.fx-level-claim{min-height:48px;margin-bottom:8px}
.sp-sum-prs{display:flex;flex-wrap:wrap;justify-content:center;gap:6px;margin:10px 0 4px}
.sp-sum-prs span{display:inline-flex;align-items:center;gap:6px;padding:6px 11px;border-radius:999px;background:color-mix(in srgb,var(--gold) 15%,transparent);color:var(--gold);font-size:12px;font-weight:600;animation:fx-rise .5s cubic-bezier(.2,1.2,.4,1) both}
.sp-sum-prs svg{width:14px;height:14px}
.fade-r{-webkit-mask-image:linear-gradient(90deg,#000 calc(100% - 34px),transparent);mask-image:linear-gradient(90deg,#000 calc(100% - 34px),transparent)}
.fade-l{-webkit-mask-image:linear-gradient(270deg,#000 calc(100% - 34px),transparent);mask-image:linear-gradient(270deg,#000 calc(100% - 34px),transparent)}
.fade-l.fade-r{-webkit-mask-image:linear-gradient(90deg,transparent,#000 34px,#000 calc(100% - 34px),transparent);mask-image:linear-gradient(90deg,transparent,#000 34px,#000 calc(100% - 34px),transparent)}
.sp-sum-prs b{font-weight:800;color:#f3e6c8;margin-left:2px;font-variant-numeric:tabular-nums}
@media (prefers-reduced-motion:reduce){.fx-level,.fx-level *,.fx-banner,.fx-banner *{animation:none!important}.fx-level-rays{display:none}.evolved .fx-art-old{display:none}}
`;
let injected = false;
export function install() {
  sfx.install();
  if (injected || typeof document === 'undefined') return; injected = true;
  const s = document.createElement('style'); s.id = 'celebrate-css'; s.textContent = STYLES; document.head.appendChild(s);
  document.addEventListener('input', e => { if (e.target?.type === 'range') fillRange(e.target); });
}

// Range sliders: paint the part left of the thumb (Safari has no accent fill).
function fillRange(el) {
  const min = Number(el.min) || 0, max = Number(el.max || 100), v = Number(el.value);
  el.style.setProperty('--fill', `${max > min ? ((v - min) / (max - min)) * 100 : 0}%`);
}
export function fillRanges(root) { root?.querySelectorAll?.('input[type=range]').forEach(fillRange); }
