// Sound effects and haptics for the whole app (not the music games, which have their own engine).
// Short, soft, synthesized sounds that belong to one family: they are tuned to a C major pentatonic
// scale, so habits checked in one after another play a small rising melody, and every sound ends
// in the same short room reverb. No audio files: everything is generated with Web Audio.
//
// iPhone notes: Web Audio may only start inside a tap, so the context is unlocked on the first
// pointerdown anywhere (see `install`). The audio session is 'ambient': the sounds mix with the
// user's own music instead of pausing it, and they follow the ring/silent switch like a native app.
// iOS has no vibration API; `haptic` uses the switch-input trick, which works on iOS 17.4–26.4.

const SOUND_KEY = 'arc-sfx', HAPTIC_KEY = 'arc-haptics';
const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};
export const soundOn = () => store.get(SOUND_KEY) !== 'off';
export const hapticsOn = () => store.get(HAPTIC_KEY) !== 'off';
export const setSound = on => store.set(SOUND_KEY, on ? 'on' : 'off');
export const setHaptics = on => store.set(HAPTIC_KEY, on ? 'on' : 'off');

const AC = () => (typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext)) || null;
let ctx = null, dry = null, wet = null;

// C major pentatonic, counted in steps from C5: 0 = C5, 1 = D5, 2 = E5, 3 = G5, 4 = A5, 5 = C6 …
const PENTA = [0, 2, 4, 7, 9];
export const stepNote = (step, base = 72) => base + 12 * Math.floor(step / 5) + PENTA[((step % 5) + 5) % 5];
const hz = midi => 440 * 2 ** ((midi - 69) / 12);

// A small room: decaying stereo noise as the impulse response.
function room(ac, seconds = 1.3) {
  const len = Math.floor(ac.sampleRate * seconds), buf = ac.createBuffer(2, len, ac.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3.2;
  }
  const conv = ac.createConvolver(); conv.buffer = buf; return conv;
}

// Builds dry and wet outputs on an audio context. Exported so the music games can play the same
// family of sounds through their own context.
export function chain(ac, level = .75) {
  const comp = ac.createDynamicsCompressor();
  comp.threshold.value = -20; comp.knee.value = 12; comp.ratio.value = 3; comp.attack.value = .003; comp.release.value = .2;
  const d = ac.createGain(); d.gain.value = level;
  const verb = room(ac), w = ac.createGain(); w.gain.value = .9;
  d.connect(comp); verb.connect(w); w.connect(d); comp.connect(ac.destination);
  return {ac, dry: d, wet: verb};
}

let noiseBuf = null;
function noise(ac) {
  if (noiseBuf && noiseBuf.sampleRate === ac.sampleRate) return noiseBuf;
  const len = ac.sampleRate, b = ac.createBuffer(1, len, ac.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return (noiseBuf = b);
}

// ---------- building blocks ----------
// A pitched voice: one or more partials, a fast attack, an exponential decay and an optional glide.
function tone(o, t, {f, peak = .2, attack = .004, decay = .3, type = 'sine', glideFrom = 1, glideTime = .04, partials = [[1, 1]], lp = 0, send = .2}) {
  const {ac} = o, g = ac.createGain(), end = t + attack + decay;
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(.0001, end);
  let out = g;
  if (lp) { const f2 = ac.createBiquadFilter(); f2.type = 'lowpass'; f2.frequency.value = lp; g.connect(f2); out = f2; }
  for (const [mult, amp, kind] of partials) {
    const osc = ac.createOscillator(), a = ac.createGain();
    osc.type = kind || type; a.gain.value = amp;
    osc.frequency.setValueAtTime(f * mult * glideFrom, t);
    if (glideFrom !== 1) osc.frequency.exponentialRampToValueAtTime(f * mult, t + glideTime);
    osc.connect(a); a.connect(g); osc.start(t); osc.stop(end + .05);
  }
  out.connect(o.dry);
  if (send && o.wet) { const s = ac.createGain(); s.gain.value = send; out.connect(s); s.connect(o.wet); }
}
// A noise burst through a filter, for clicks, clacks, whooshes and sparkle.
function hiss(o, t, {dur = .03, type = 'bandpass', f = 3000, to = 0, q = 1, peak = .1, attack = .002, send = 0}) {
  const {ac} = o, s = ac.createBufferSource(), flt = ac.createBiquadFilter(), g = ac.createGain();
  s.buffer = noise(ac); flt.type = type; flt.Q.value = q;
  flt.frequency.setValueAtTime(f, t); if (to) flt.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + attack); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
  s.connect(flt); flt.connect(g); g.connect(o.dry);
  if (send && o.wet) { const w = ac.createGain(); w.gain.value = send; g.connect(w); w.connect(o.wet); }
  s.start(t, Math.random() * .5); s.stop(t + dur + .05);
}
// Mallet: a soft marimba-like note (fundamental plus the bright 4th partial that dies quickly).
const mallet = (o, t, midi, peak = .16, decay = .45, send = .28) => {
  tone(o, t, {f: hz(midi), peak, decay, partials: [[1, 1], [2, .12]], send});
  tone(o, t, {f: hz(midi) * 4, peak: peak * .22, decay: .07, send: 0});
};
// Bell: a clear high ping with a long shimmering tail.
const bell = (o, t, midi, peak = .09, decay = .9, send = .45) =>
  tone(o, t, {f: hz(midi), peak, decay, partials: [[1, 1], [2.76, .18], [5.4, .06]], send});
// Pad: a warm swelling chord tone.
function pad(o, t, midi, peak = .05, attack = .12, decay = 1.3) {
  const {ac} = o, g = ac.createGain(), flt = ac.createBiquadFilter();
  flt.type = 'lowpass'; flt.frequency.setValueAtTime(700, t); flt.frequency.exponentialRampToValueAtTime(3600, t + attack + .2);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + attack); g.gain.exponentialRampToValueAtTime(.0001, t + attack + decay);
  for (const det of [-7, 6]) {
    const osc = ac.createOscillator(); osc.type = 'triangle'; osc.frequency.value = hz(midi); osc.detune.value = det;
    osc.connect(flt); osc.start(t); osc.stop(t + attack + decay + .1);
  }
  flt.connect(g); g.connect(o.dry);
  if (o.wet) { const w = ac.createGain(); w.gain.value = .5; g.connect(w); w.connect(o.wet); }
}
const sparkle = (o, t, n = 4, from = 12, gap = .045, peak = .05) => {
  for (let i = 0; i < n; i++) bell(o, t + i * gap, stepNote(from + i), peak * (1 - i * .12), .5, .55);
  hiss(o, t, {dur: .35 + n * gap, type: 'highpass', f: 7000, peak: .018, attack: .02, send: .4});
};

// ---------- the sounds ----------
// Each takes the output, a start time and options. Keep them under ~1.5 s and never harsh.
export const voices = {
  // A habit checked in. `step` = how many are done today, so the pitch climbs through the day.
  // `soft`: a partial log, a smaller pop without the bell.
  pop(o, t, {step = 0, soft = false} = {}) {
    const m = stepNote(Math.min(step, 9)), k = soft ? .55 : 1;
    hiss(o, t, {dur: .014, f: 3800, q: .8, peak: .1 * k});
    tone(o, t, {f: hz(m), peak: .32 * k, decay: .2, glideFrom: 1.32, glideTime: .035, partials: [[1, 1], [2, .12]], send: .18});
    if (!soft) bell(o, t + .025, m + 12, .07, .55, .5);
  },
  // A check-in taken back: low, muted, short.
  untick(o, t) { tone(o, t, {f: 330, peak: .2, decay: .11, type: 'triangle', glideFrom: 1.25, glideTime: .05, lp: 1800, send: 0}); },
  // Every habit of the day done: a warm marimba run up the scale.
  perfect(o, t) {
    [0, 2, 3, 5, 7, 8].forEach((s, i) => mallet(o, t + i * .07, stepNote(s), .14 - i * .006));
    pad(o, t + .38, 72, .035); pad(o, t + .38, 76, .03); pad(o, t + .38, 79, .03);
    sparkle(o, t + .42, 3, 13);
  },
  // A new level: rising arpeggio, then a chord that opens up, with a little sparkle on top.
  level(o, t) {
    [0, 2, 3, 5, 7].forEach((s, i) => mallet(o, t + i * .06, stepNote(s), .15));
    for (const m of [60, 67, 72, 76, 79, 86]) pad(o, t + .3, m, m < 70 ? .06 : .04, .1, 1.5);
    bell(o, t + .32, 91, .06, 1.2); sparkle(o, t + .42, 5, 11, .05);
  },
  // A new character form: a deep whoosh and boom before the level fanfare.
  evolve(o, t) {
    hiss(o, t, {dur: .75, type: 'bandpass', f: 220, to: 3800, q: 1.4, peak: .16, attack: .45, send: .5});
    tone(o, t + .55, {f: 70, peak: .3, decay: .9, glideFrom: 1.6, glideTime: .25, partials: [[1, .6], [2, 1], [3, .45], [4, .2]], lp: 1100, send: .3});
    voices.level(o, t + .62);
  },
  // One set logged: a plate clack with a low thump.
  set(o, t) {
    hiss(o, t, {dur: .04, f: 2300, q: 1.3, peak: .62});
    tone(o, t, {f: 640, peak: .45, decay: .09, partials: [[1, 1], [2.76, .45]], send: .06});
    tone(o, t, {f: 1870, peak: .15, decay: .14, partials: [[1, 1], [1.41, .7]], send: .12});
    tone(o, t, {f: 140, peak: .44, decay: .12, glideFrom: 1.8, glideTime: .05, partials: [[1, 1], [2, .45], [3, .15]], send: 0});
  },
  // A personal record: a quick bright sparkle.
  pr(o, t) { sparkle(o, t, 4, 10, .05, .07); },
  // Rest countdown 3-2-1: a soft wood tick.
  tick(o, t) { tone(o, t, {f: 1320, peak: .78, decay: .07, partials: [[1, 1], [2.02, .3]], send: .05}); hiss(o, t, {dur: .014, f: 4200, q: .9, peak: .1}); },
  // Rest is over: a two-tone bell.
  go(o, t) { bell(o, t, stepNote(3), .11, 1); bell(o, t + .13, stepNote(5), .13, 1.4); },
  // A workout saved: a short victory chord with a lift into it.
  save(o, t) {
    mallet(o, t, 67, .12, .2); mallet(o, t + .08, 72, .13, .25);
    for (const m of [60, 64, 67, 72, 76]) tone(o, t + .17, {f: hz(m), peak: m < 66 ? .07 : .05, decay: 1, type: 'triangle', partials: [[1, 1], [2, .25], [3, .08]], lp: 3400, send: .35});
    sparkle(o, t + .22, 4, 12);
  },
  // A new skill level or reward unlocked: a latch click and a rising glide into a bell.
  unlock(o, t) {
    hiss(o, t, {dur: .02, f: 5200, q: .9, peak: .1});
    tone(o, t + .02, {f: 1500, peak: .07, decay: .22, glideFrom: .35, glideTime: .2, send: .3});
    bell(o, t + .2, stepNote(10), .1, 1.1);
  },
  // A quest or reward claimed: a soft two-note coin.
  coin(o, t) {
    tone(o, t, {f: 988, peak: .08, decay: .07, partials: [[1, 1], [2, .2]], send: .1});
    tone(o, t + .075, {f: 1319, peak: .1, decay: .38, partials: [[1, 1], [2, .2]], send: .3});
  },
  // Something new in the notification centre (a squad mate cheered, someone trained): a soft rising
  // two-note chime, quieter than a check-in so it never competes with what you are doing.
  notify(o, t) { bell(o, t, stepNote(8), .06, .7, .45); bell(o, t + .09, stepNote(10), .075, 1, .5); },
  // Moving between tabs and pages: a barely-there wooden tick, like a native segmented control.
  tap(o, t) { tone(o, t, {f: 1760, peak: .05, decay: .028, partials: [[1, 1], [2.4, .25]], send: 0}); hiss(o, t, {dur: .01, f: 5200, q: .8, peak: .03}); },
  // A switch or choice flipped (on/off, theme, language): a small two-step click.
  toggle(o, t, {on = true} = {}) { tone(o, t, {f: on ? 1240 : 990, peak: .07, decay: .035, partials: [[1, 1], [2, .2]], send: 0}); tone(o, t + .045, {f: on ? 1660 : 830, peak: .06, decay: .05, partials: [[1, 1], [2, .2]], send: .05}); },
  // Something sent to the squad (a post, a photo, a friend request): a short rising air whoosh into a soft ping.
  send(o, t) { hiss(o, t, {dur: .16, type: 'bandpass', f: 900, to: 4200, q: 1.1, peak: .05, attack: .05, send: .25}); bell(o, t + .12, stepNote(9), .07, .6, .4); },
  // A reaction on a post: a bubbly blip.
  react(o, t) { tone(o, t, {f: 640, peak: .28, decay: .08, glideFrom: 1.45, glideTime: .06, partials: [[1, 1], [2, .1]], send: .15}); },
  // Music games: right and wrong answers. High and airy or low and unpitched, so they never pull the
  // ear towards another key right after a cadence.
  correct(o, t) {
    hiss(o, t, {dur: .2, type: 'highpass', f: 6500, peak: .025, attack: .01, send: .4});
    bell(o, t, 100, .07, .4, .4); bell(o, t + .055, 107, .05, .5, .5);
  },
  combo(o, t) { voices.correct(o, t); bell(o, t + .11, 112, .04, .6, .6); },
  miss(o, t) {
    // Overtones at 2x and 3x so the low thud still reaches a phone speaker, which drops most below 400 Hz.
    tone(o, t, {f: 180, peak: .2, decay: .14, type: 'triangle', glideFrom: 1.4, glideTime: .05, partials: [[1, 1], [2, .6], [3, .3]], lp: 2200, send: 0});
    hiss(o, t, {dur: .06, type: 'lowpass', f: 900, peak: .08, send: 0});
  },
  // One star on the result screen; `n` (0, 1, 2) climbs.
  star(o, t, {n = 0} = {}) { bell(o, t, stepNote(10 + n * 2), .1, .9, .5); sparkle(o, t + .04, 2, 12 + n * 2, .04, .035); },
  // Something failed: two soft low bumps, never a buzzer.
  error(o, t) {
    tone(o, t, {f: 330, peak: .18, decay: .08, type: 'triangle', partials: [[1, 1], [2, .45]], lp: 2000, send: 0});
    tone(o, t + .11, {f: 294, peak: .16, decay: .1, type: 'triangle', partials: [[1, 1], [2, .45]], lp: 2000, send: 0});
  },
};

// ---------- playback ----------
// Leaves the audio session alone while a music game is open (it needs 'playback' or the microphone).
function ambient() {
  try { if (navigator.audioSession && !document.querySelector('.mg') && navigator.audioSession.type !== 'ambient') navigator.audioSession.type = 'ambient'; } catch {}
}
export function unlock() {
  const C = AC(); if (!C) return null;
  if (!ctx) {
    ambient();
    try { ctx = new C({latencyHint: 'interactive'}); } catch { return null; }
    ({dry, wet} = chain(ctx));
    // One silent sample starts the output on older iPhones.
    const s = ctx.createBufferSource(); s.buffer = ctx.createBuffer(1, 1, 22050); s.connect(ctx.destination); s.start(0);
  }
  if (ctx.state !== 'running') ctx.resume?.().catch(() => {});
  return ctx;
}
// Plays a sound now (or after `delay` seconds). Silent when sounds are off or the app is hidden.
export function play(name, opts = {}, delay = 0) {
  if (!soundOn() || typeof document === 'undefined' || document.hidden || !voices[name]) return;
  const ac = unlock(); if (!ac) return;
  ambient();
  try { voices[name]({ac, dry, wet}, ac.currentTime + .005 + delay, opts); } catch {}
}

// ---------- haptics ----------
const isIOS = () => typeof navigator !== 'undefined' && (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
let iosSwitch = null;
function iosTap() {
  try {
    if (!iosSwitch) {
      iosSwitch = document.createElement('label'); iosSwitch.setAttribute('aria-hidden', 'true'); iosSwitch.style.display = 'none';
      const input = document.createElement('input'); input.type = 'checkbox'; input.setAttribute('switch', ''); input.tabIndex = -1;
      iosSwitch.appendChild(input); iosSwitch.addEventListener('click', e => e.stopPropagation()); input.addEventListener('click', e => e.stopPropagation());
      document.head.appendChild(iosSwitch);
    }
    iosSwitch.click();
  } catch {}
}
const PATTERNS = {light: [8], medium: [16], heavy: [28], success: [10, 70, 16], error: [18, 50, 18, 50, 18]};
export function haptic(kind = 'light') {
  if (!hapticsOn() || typeof navigator === 'undefined') return;
  const p = PATTERNS[kind] || PATTERNS.light;
  // iOS has one strength: the first tap runs inside the touch (later ones may be dropped), heavier kinds add taps.
  if (isIOS()) { const taps = kind === 'heavy' ? 2 : Math.ceil(p.length / 2); iosTap(); for (let i = 1; i < taps; i++) setTimeout(iosTap, i * 70); return; }
  try { navigator.vibrate?.(p.length === 1 ? p[0] : p); } catch {}
}
// Sound and haptic together, the usual way to give feedback.
export function feel(name, kind = 'light', opts = {}) { play(name, opts); haptic(kind); }

// Unlocks audio on the first touch, so later sounds can play even after an awaited save.
let installed = false;
export function install() {
  if (installed || typeof window === 'undefined') return; installed = true;
  const wake = () => { if (soundOn()) unlock(); };
  for (const type of ['pointerdown', 'touchend', 'keydown']) window.addEventListener(type, wake, {capture: true, passive: true});
}
