// Notifications: streak reminders from the server (Web Push, supabase/029) and a lock-screen notice while a
// workout is running. iPhone only allows web notifications for an app added to the home screen (iOS 16.4+).
// A web app cannot show a live, ticking timer like a native Live Activity, so the workout notice says when the
// workout started and how long it had run when you left the app; it is refreshed every time you leave.
import {config} from './config.js';
import {lang, translate} from './i18n.js';
import {activities} from './cardio.js';
import {realElapsed} from './strength.js';

const PREF = 'arc-push', HOURS = [18, 19, 20, 21], TAG = 'active-workout';
const readPref = () => { try { return {on: false, hour: 19, workout: true, reactions: true, rest: true, squad: true, weekly: true, ...JSON.parse(localStorage.getItem(PREF) || '{}')}; } catch { return {on: false, hour: 19, workout: true, reactions: true, rest: true, squad: true, weekly: true}; } };
const writePref = p => { try { localStorage.setItem(PREF, JSON.stringify(p)); } catch { /* private mode: the choice lasts this session */ } };
const keyBytes = b64 => { const s = atob((b64 + '='.repeat((4 - b64.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(s, c => c.charCodeAt(0)); };
const clock = ms => new Date(ms).toLocaleTimeString(lang === 'en' ? 'en-GB' : 'sv-SE', {hour: '2-digit', minute: '2-digit'});

// What is running right now, if anything: {title, startedAt, minutes}.
export function activeWorkout(state, now = Date.now()) {
  const c = state?.cardio?.active, w = state?.strength?.active;
  if (c?.startedAt) return {title: activities.find(a => a.id === c.kind)?.name || 'Konditionspass', startedAt: c.startedAt, minutes: Math.max(0, (now - c.startedAt) / 60000)};
  if (w?.startedAt) return {title: 'Styrkepass', startedAt: w.startedAt, minutes: realElapsed(w, now), paused: Boolean(w.pausedAt)};
  return null;
}
// Notification text for a running workout. Kept in both languages here because the system shows it outside the app.
export function workoutNotice(active, language = lang) {
  const min = Math.floor(active.minutes), sv = language !== 'en';
  const title = sv ? `${active.paused ? 'Pausat' : 'Pågående'} pass · ${active.title}` : `${active.paused ? 'Paused' : 'Workout running'} · ${translate(active.title, 'en')}`;
  const body = sv ? `Startade ${clock(active.startedAt)} · ${min} min hittills. Tryck för att fortsätta.` : `Started ${clock(active.startedAt)} · ${min} min so far. Tap to continue.`;
  return {title, body};
}

export function createPush({getState, getMode, cloud, button, toast, I, standalone}) {
  let pref = readPref(), status = 'checking', busy = false;
  const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const registration = () => navigator.serviceWorker?.getRegistration();

  async function refresh() {
    if (!supported()) status = standalone() ? 'unsupported' : 'install';
    else if (Notification.permission === 'denied') status = 'denied';
    else { const sub = await (await registration())?.pushManager.getSubscription().catch(() => null); status = sub && Notification.permission === 'granted' ? 'on' : 'off'; }
    const box = document.getElementById('push-settings');
    if (box) box.innerHTML = inner();
    const ask = document.getElementById('push-ask');
    if (ask) ask.innerHTML = askInner();
  }

  function inner() {
    const chip = (label, action, active) => button(label, action, `push-chip ${active ? 'active' : ''}`, `aria-pressed="${active}"`);
    if (getMode() !== 'cloud' && status !== 'install') return `<p>Påminnelser kräver ett konto. Anslut med Google för att slå på dem.</p>`;
    if (status === 'install') return `<p>Lägg appen på hemskärmen först. Öppna den sedan därifrån och slå på notiser här.</p>`;
    if (status === 'unsupported') return `<p>Den här enheten stöder inte notiser. På iPhone krävs iOS 16.4 eller senare.</p>`;
    if (status === 'denied') return `<p>Notiser är blockerade. Slå på dem i iPhone-inställningar → Notiser → Beyond Self.</p>`;
    if (status === 'checking') return `<p class="muted">Kollar notiser…</p>`;
    const on = status === 'on', pair = (label, key) => `<div class="push-hours"><span>${label}</span><div class="push-chips">${chip('På', `push:${key}:1`, pref[key])}${chip('Av', `push:${key}:0`, !pref[key])}</div></div>`;
    return `<p>${on ? 'Notiserna är på. Välj vad du vill få veta.' : 'Vilan är slut, någon hejar på dig, din streak behöver dig: få veta det på låsskärmen.'}</p>
      ${on ? '' : button(I('bell') + ' Slå på notiser', 'push:on', 'btn', busy ? 'disabled' : '')}
      ${on ? `<div class="push-hours"><span>Streak-påminnelse kl</span><div class="push-chips">${HOURS.map(h => chip(`${h}:00`, 'push:hour:' + h, pref.hour === h)).join('')}</div></div>
      ${pair('När vilan mellan set är slut', 'rest')}
      ${pair('När någon i squadet har tränat', 'squad')}
      ${pair('När någon reagerar på mina inlägg', 'reactions')}
      ${pair('Veckosammanfattning på söndagar', 'weekly')}
      ${pair('Pågående pass på låsskärmen', 'workout')}
      <div class="push-actions">${button(I('bell') + ' Skicka en testnotis', 'push:test', 'btn secondary', busy ? 'disabled' : '')}${button('Stäng av alla', 'push:off', 'btn ghost', busy ? 'disabled' : '')}</div>` : ''}`;
  }

  // A one-tap card on Today while reminders are off. iPhone only shows the permission prompt after a tap,
  // so this is the shortest possible path. "Inte nu" hides it for two weeks.
  function askInner() {
    if (getMode() !== 'cloud' || (pref.askedAt && Date.now() - pref.askedAt < 14 * 864e5)) return '';
    if (status === 'install') return `<section class="push-ask card"><span class="push-ask-icon">${I('bell')}</span><div><strong>Missa aldrig din streak</strong><p>Lägg appen på hemskärmen, så kan du få en påminnelse innan flamman slocknar.</p><div class="push-ask-actions">${button('Visa hur', 'install', 'btn')}${button('Inte nu', 'push:later', 'btn ghost')}</div></div></section>`;
    if (status !== 'off') return '';
    return `<section class="push-ask card"><span class="push-ask-icon">${I('bell')}</span><div><strong>Missa aldrig din streak</strong><p>Slå på notiser så säger vi till när vilan är slut, när squadet hejar på dig och innan din streak slocknar.</p><div class="push-ask-actions">${button('Slå på notiser', 'push:on', 'btn')}${button('Inte nu', 'push:later', 'btn ghost')}</div></div></section>`;
  }
  // A small tip at the bottom of the notification centre while push is off.
  function tipHTML() {
    if (getMode() !== 'cloud' || !['off', 'install'].includes(status)) return '';
    return `<div class="inbox-tip">${I('bell')}<span><strong>Få notiserna på låsskärmen</strong>${status === 'install' ? 'Lägg appen på hemskärmen först.' : 'Reaktioner, vilotimer och streak-påminnelser.'}</span>${button(status === 'install' ? 'Visa hur' : 'Slå på', status === 'install' ? 'install' : 'push:on', 'btn')}</div>`;
  }
  function askHTML() { if (status === 'checking') refresh(); return `<div id="push-ask">${askInner()}</div>`; }

  function settingsHTML() { refresh(); return `<div class="settings-row push-settings"><div><h3>Notiser</h3><div id="push-settings">${inner()}</div></div></div>`; }

  async function subscribe() {
    const reg = await registration();
    if (!reg) throw Error('Notiser fungerar på den publicerade appen, inte i förhandsvisningen.');
    const sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: keyBytes(config.vapidPublicKey)});
    await cloud.savePush(sub.toJSON(), pref.hour, lang === 'en' ? 'en' : 'sv');
  }

  async function action([cmd, arg]) {
    if (busy) return;
    busy = true;
    try {
      if (cmd === 'on') {
        // Must run straight from the tap: iPhone only asks for permission inside a user gesture.
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') { toast(permission === 'denied' ? 'Notiser är blockerade i iPhone-inställningarna.' : 'Notiser är inte påslagna.'); return; }
        await subscribe(); pref = {...pref, on: true}; writePref(pref);
        if (!pref.reactions) await cloud.pushReactions?.(false).catch(() => {});
        toast('Notiserna är på. Välj vad du vill få veta under Inställningar.');
      } else if (cmd === 'off') {
        const sub = await (await registration())?.pushManager.getSubscription();
        if (sub) { await cloud.removePush(sub.endpoint).catch(() => {}); await sub.unsubscribe(); }
        pref = {...pref, on: false}; writePref(pref); toast('Notiserna är avstängda.');
      } else if (cmd === 'hour') {
        pref = {...pref, hour: Number(arg)}; writePref(pref); await subscribe(); toast(`Påminnelser kl ${arg}:00.`);
      } else if (cmd === 'reactions') {
        pref = {...pref, reactions: arg === '1'}; await cloud.pushReactions(pref.reactions); writePref(pref);
        toast(pref.reactions ? 'Du får en notis när någon reagerar på dina inlägg.' : 'Inga notiser för reaktioner.');
      } else if (cmd === 'squad') {
        pref = {...pref, squad: arg === '1'}; await cloud.pushSquad(pref.squad); writePref(pref);
        toast(pref.squad ? 'Du får en notis när någon i squadet har tränat.' : 'Inga notiser när squadet tränar.');
      } else if (cmd === 'weekly') {
        pref = {...pref, weekly: arg === '1'}; await cloud.pushWeekly(pref.weekly); writePref(pref);
        toast(pref.weekly ? 'Du får en kort sammanfattning av veckan varje söndag.' : 'Ingen veckosammanfattning.');
      } else if (cmd === 'rest') {
        pref = {...pref, rest: arg === '1'}; writePref(pref);
        if (!pref.rest) await cloud.scheduleRestPush(0).catch(() => {});
        toast(pref.rest ? 'Telefonen säger till när vilan är slut, även när den är låst.' : 'Ingen notis när vilan är slut.');
      } else if (cmd === 'test') {
        const reg = await registration();
        if (!reg) throw Error('Notiser fungerar på den publicerade appen, inte i förhandsvisningen.');
        const sv = lang !== 'en';
        await reg.showNotification(sv ? 'Så här ser det ut 🔔' : 'This is how it looks 🔔', {body: sv ? 'Dina notiser från Beyond Self fungerar.' : 'Your Beyond Self notifications work.', tag: 'test', icon: './icon-192.png', badge: './icon-192.png', data: {url: './'}});
        toast('Testnotisen är skickad. Kolla låsskärmen eller notiscentret.');
      } else if (cmd === 'later') {
        pref = {...pref, askedAt: Date.now()}; writePref(pref);
      } else if (cmd === 'workout') {
        pref = {...pref, workout: arg === '1'}; writePref(pref);
        if (!pref.workout) clearWorkout();
      }
    } catch (e) {
      toast(/set_push_reactions/i.test(e?.message || '') ? 'Notiser för reaktioner aktiveras med databasuppdatering 037.' : /set_push_(squad|weekly)/i.test(e?.message || '') ? 'De nya notiserna aktiveras med databasuppdatering 041.' : /push_subscription|schema cache|does not exist/i.test(e?.message || '') ? 'Notiser aktiveras med databasuppdatering 029.' : e?.message || 'Notiserna kunde inte ändras.');
    } finally { busy = false; await refresh(); }
  }

  async function clearWorkout() {
    const reg = await registration().catch(() => null);
    (await reg?.getNotifications?.({tag: TAG}).catch(() => []) || []).forEach(n => n.close());
  }
  // Leaving the app with a workout running puts a notice on the lock screen; coming back removes it.
  async function showWorkout() {
    if (!pref.workout || !supported() || Notification.permission !== 'granted') return;
    const active = activeWorkout(getState());
    if (!active) return;
    const reg = await registration().catch(() => null), {title, body} = workoutNotice(active);
    await reg?.showNotification(title, {body, tag: TAG, renotify: false, silent: true, icon: './icon-192.png', badge: './icon-192.png', data: {url: './#training'}}).catch(() => {});
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) showWorkout(); else clearWorkout(); });

  // Rest timer alert (supabase/041). The alert is booked on the server as soon as a rest starts, because a
  // phone that is being locked may not get a request out in time. If the app is still on screen just before
  // the rest ends, the booking is cancelled again: the app plays its own bell then. Hidden apps on iPhone
  // are frozen, so the cancel never runs there and the server's alert arrives on the lock screen.
  let restTimer = null, restUntil = 0;
  const restWanted = () => pref.rest && getMode() === 'cloud' && status === 'on';
  function rest(until) {
    clearTimeout(restTimer); restTimer = null;
    const seconds = Math.round((until - Date.now()) / 1000);
    if (!until || seconds < 6) { if (restUntil) cloud.scheduleRestPush?.(0).catch(() => {}); restUntil = 0; return; }
    if (!restWanted()) return;
    restUntil = until;
    cloud.scheduleRestPush?.(seconds - 1).catch(() => { restUntil = 0; });
    restTimer = setTimeout(function near() {
      if (until !== restUntil) return;
      if (document.hidden) { restTimer = setTimeout(near, 1000); return; }
      restUntil = 0; cloud.scheduleRestPush?.(0).catch(() => {});
    }, Math.max(0, until - Date.now() - 4000));
  }
  window.addEventListener('arc-rest', e => rest(e.detail || 0));

  refresh();
  return {settingsHTML, askHTML, tipHTML, action, clearWorkout, isOn: () => status === 'on'};
}
