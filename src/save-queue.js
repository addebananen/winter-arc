// Cloud save queue. A change is already on screen when it gets here; the queue saves it in the background.
//
// - Changes are sent in order, in batches. A job marked `alone` (finishing a workout) travels in a save of its
//   own, because the server compares it with the workout it already holds (supabase/007).
// - No network, a timeout or a gateway error keeps the changes: they are stored on the device (also over a
//   restart) and retried with a growing pause, and at once when the app asks (`retry`, on the `online` event).
// - Only a refusal by the server's own rules, or a change that no longer applies, is rolled back, and the
//   app is told once (`refusal`). When several changes were sent together, they are tried again one at a
//   time, so that only the refused one is lost.
// - A save whose answer was lost is recognised on the next try, so nothing is applied twice.
// - The queue itself remembers which revision its changes build on. A save is only accepted on top of that
//   revision, so a retry can never write an old screen over what another device saved in between.
import {intent} from './save-recovery.js';

// Postgres classes raised by the save itself (P0001 from `raise exception`, bad data, broken rules) and
// PostgREST's "no such function". Everything else (no code, 5xx, an expired token) may work on the next try.
const REFUSED = /^(P0|22|23|42|PGRST2)/;
export const refused = e => !!e && (e.replay === true || REFUSED.test(String(e.code || '')));
const conflict = e => /revision|conflict/i.test(e?.message || '');
const replayError = e => { try { e.replay = true; return e; } catch { return Object.assign(Error(String(e)), {replay: true}); } };
// A short fingerprint of a state's intent (cyrb53), small enough to keep on the device.
function mark(text) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

export function createSaveQueue({
  save, load, revision = () => null,     // the cloud: save(state, onRevision) → saved state, load() → state, revision() → the revision of the last answer
  get, set, normalize,                   // the app's state: read it, replace it, tidy it after a change
  adopt = s => set(s),                   // make a freshly loaded state the app's state (with the app's own start-up steps)
  store = null, key = () => 'arc-unsynced',
  status = () => {}, changed = () => {}, refusal = () => {},
  wait = 15000, patience = 4000, timers = globalThis,
}) {
  // `onServer` is the last state the server is known to hold and `base` its revision: what `pending` builds on.
  let pending = [], onServer = null, base = null, saving = null, retryTimer = null, retryDelay = 0, offline = false, attempts = [], flying = null, single = false, told = false, stopped = false;

  // ---------- kept on the device ----------
  // The states at the cuts between saves come first, then the state as it is now: saved in that order after a restart.
  // `tried` marks this device's own saves that got no answer: one of them may be what the server holds at the next start.
  const keep = () => {
    if (!store) return;
    const steps = pending.slice(1).filter(j => j.cut && j.before).map(j => j.before);
    const tried = [...attempts.map(a => a.mark), flying].filter(Boolean);
    try { store.setItem(key(), JSON.stringify({rev: base, tried, steps, state: get()})); } catch {}
  };
  const drop = () => { try { store?.removeItem(key()); } catch {} };
  const read = () => { try { return JSON.parse(store?.getItem(key()) || 'null'); } catch { return null; } };

  function job(mutator, before) {
    const j = {mutator, alone: !!mutator.alone};
    j.cut = j.alone || !!pending.at(-1)?.alone;
    if (j.cut) j.before = before;
    let settle, reject, saved, lost;
    // `done`: the caller can move on (saved, or safely waiting for the network). Rejects when the server refuses first.
    j.done = new Promise((res, rej) => { settle = res; reject = rej; });
    // `saved`: the server really has it.
    j.saved = new Promise((res, rej) => { saved = res; lost = rej; }); j.saved.catch(() => {});
    j.settle = () => { if (!j.settled) { j.settled = true; settle(); } };
    j.ok = () => { j.isSaved = true; j.settle(); saved(); };
    j.no = e => { if (!j.settled) { j.settled = true; j.heard = true; reject(e); } lost(e); };
    return j;
  }

  // A change made by `mutator`, already applied to the app's state. `before` is the state just before it.
  function add(mutator, before) {
    // Nothing waiting: the screen before this change is what the server holds.
    if (!pending.length && !saving) { onServer = before; base = revision(); }
    told = false;
    const j = job(mutator, before);
    pending.push(j);
    if (saving || stopped) keep();   // otherwise the save that starts right below stores it
    if (offline) j.settle(); else { status('saving'); timers.setTimeout(j.settle, patience); }
    flush();
    return j;
  }

  const nextSlice = () => {
    if (single || pending[0].alone) return [pending[0]];
    const cut = pending.findIndex(j => j.alone);
    return cut < 0 ? pending.slice() : pending.slice(0, cut);
  };
  const replay = (state, jobs) => { for (const j of jobs) { j.mutator(state); normalize(state); } return state; };

  // A save that failed without a clear no may still have landed: remember what it held.
  // `own` saves build on this device's own line of changes; a save rebuilt on another device's state does not.
  const remember = sent => { if (sent && !attempts.includes(sent)) attempts = [...attempts.slice(-4), sent]; };
  async function trySave(candidate, jobs, token, rev, own) {
    const sign = intent(candidate), sent = {intent: sign, jobs: jobs.slice(), mark: own ? mark(sign) : null};
    token.sent = sent;
    if (own) { flying = sent.mark; keep(); }
    try { const state = await save(candidate, rev); return {state, rev: revision()}; }
    catch (error) { if (!token.dead && !conflict(error) && !refused(error)) remember(sent); throw error; }
    finally { if (flying === sent.mark) flying = null; }
  }
  async function send(candidate, slice, token) {
    try { return await trySave(candidate, slice, token, base, true); }
    catch (error) {
      if (token.dead || !conflict(error)) throw error;
      // Someone saved in between: this device earlier (the answer was lost), or another device.
      const latest = await load(), rev = revision();
      if (token.dead || !latest) throw error;
      const now = intent(latest);
      if (now === intent(candidate)) return {state: latest, rev};
      const landed = [...attempts].reverse().find(a => a.intent === now), missing = landed ? slice.filter(j => !landed.jobs.includes(j)) : slice;
      if (missing.some(j => j.once)) throw replayError(Error('Osparade ändringar från förra gången kunde inte sparas.'));
      if (!missing.length) return {state: latest, rev, also: landed.jobs};
      try { replay(latest, missing); } catch (e) { throw replayError(e); }
      const got = await trySave(latest, slice, token, rev, false);
      return landed ? {...got, also: landed.jobs} : got;
    }
  }
  // A request that hangs on a dead connection counts as no network; what it had in flight may still land.
  function inTime(candidate, slice) {
    const token = {dead: false, sent: null};
    let timer;
    return Promise.race([
      send(candidate, slice, token),
      new Promise((_, rej) => { timer = timers.setTimeout(() => { token.dead = true; remember(token.sent); rej(Error('Save timed out')); }, wait); }),
    ]).finally(() => timers.clearTimeout(timer));
  }

  function flush(timed = false) {
    if (saving) return saving;
    if (stopped || !pending.length) return Promise.resolve();
    timers.clearTimeout(retryTimer); retryTimer = null;
    saving = run(timed).finally(() => { saving = null; if (pending.length && !retryTimer && !stopped) flush(); });
    return saving;
  }

  async function run(timed) {
    let clashes = 0;
    while (pending.length && !stopped) {
      const slice = nextSlice();
      let candidate, got;
      // Everything waiting fits in one save: send what is on screen. Otherwise build the save from the server's state.
      try { candidate = slice.length === pending.length ? structuredClone(get()) : replay(structuredClone(onServer), slice); }
      catch (e) { if (slice.length > 1) { single = true; continue; } return rollBack(replayError(e), slice); }
      try { got = await inTime(candidate, slice); }
      catch (e) {
        if (stopped) return;
        // Another device saved again while this one was catching up: go round once more.
        if (conflict(e) && !e.replay && clashes++ < 3) continue;
        if (refused(e) && !conflict(e)) {
          // One of several changes is the problem: send them one at a time, so only that one is lost.
          if (slice.length > 1 && (e.replay || /^(P0|22|23)/.test(String(e.code || '')))) { single = true; continue; }
          return rollBack(e, slice);
        }
        offline = true; status('offline'); keep(); pending.forEach(j => j.settle());
        // The pause grows with each try the timer makes, not with each tap made meanwhile.
        if (timed || !retryDelay) retryDelay = Math.min(30000, Math.max(3000, retryDelay * 2));
        retryTimer = timers.setTimeout(() => { retryTimer = null; flush(true); }, retryDelay);
        changed(); return;
      }
      if (stopped) return;
      const sent = new Set([...slice, ...(got.also || [])]), saved = got.state;
      pending = pending.filter(j => !sent.has(j)); attempts = []; offline = false; retryDelay = 0;
      onServer = structuredClone(saved); base = got.rev;
      // On screen: what the server has now, plus what is still waiting.
      const dropped = [];
      for (const j of pending) { try { j.mutator(saved); normalize(saved); } catch (e) { dropped.push(j); } }
      if (dropped.length) pending = pending.filter(j => !dropped.includes(j));
      set(saved); sent.forEach(j => j.ok());
      if (dropped.length) { const silent = dropped.some(j => j.quiet || j.settled); dropped.forEach(j => j.no(replayError(Error('Ändringen gick inte att spara.')))); refusal({before: get(), silent, again: told}); told = true; }
      if (pending.length) { keep(); status('saving'); } else { single = false; told = false; drop(); status(''); }
      changed();
    }
  }

  // The server said no to `jobs`. Show its latest state (or the last saved one) with everything else that waits on top.
  async function rollBack(error, jobs) {
    const before = get();
    let fresh = null, rev = null;
    try { fresh = await load(); rev = revision(); } catch {}
    if (stopped) return;
    // What the server holds may be one of this device's own saves whose answer was lost: those changes are in.
    const sign = fresh ? intent(fresh) : null, landed = sign ? [...attempts].reverse().find(a => a.intent === sign) : null;
    const safe = new Set(landed ? landed.jobs : []);
    attempts = [];
    // The server checks its rules against what it holds now. If that has moved on since `base`, its no may only be
    // about this device's old picture: the changes get one more try on top of the fresh state.
    const again = !!fresh && base != null && rev !== base && !error.replay && !jobs.some(j => j.once || j.again);
    if (again) jobs.forEach(j => { j.again = true; });
    // Snapshots from before a restart only make sense together.
    const gone = new Set(again ? [] : jobs.some(j => j.once) ? [...jobs, ...pending.filter(j => j.once)] : jobs);
    if (fresh) { adopt(fresh); base = rev; } else if (onServer) set(structuredClone(onServer));
    const state = get(), rest = pending, lost = [];
    onServer = structuredClone(state); pending = [];
    for (const j of rest) {
      if (safe.has(j)) { j.ok(); continue; }
      if (gone.has(j)) { lost.push([j, error]); continue; }
      try { j.mutator(state); normalize(state); pending.push(j); } catch (e) { lost.push([j, replayError(e)]); }
    }
    set(state); offline = false;
    if (pending.length) keep(); else { single = false; drop(); }
    const silent = lost.some(([j]) => j.quiet || j.settled);
    lost.forEach(([j, e]) => j.no(e));
    status(!fresh ? 'failed' : pending.length ? 'saving' : '');
    // `again`: the app was told a moment ago, and nothing new was tapped since.
    if (lost.length) { refusal({before, silent, error, again: told}); told = true; }
    changed();
  }

  // After a restart: changes that never reached the server are put back, if the server has not moved on since.
  // Returns {state} to show, {dropped: true} when they had to be given up, or null.
  function restore(remote) {
    const kept = read();
    if (!kept?.state) return null;
    const here = remote ? mark(intent(remote)) : null, now = revision();
    // The server may hold one of this device's own saves whose answer never came: the rest still belongs on top of it.
    const ours = kept.rev != null && (kept.rev === now || (kept.tried || []).includes(here));
    if (!remote || !ours) { drop(); return {dropped: !!remote && mark(intent(kept.state)) !== here}; }
    let snaps = [...(kept.steps || []), kept.state];
    for (let i = snaps.length - 1; i >= 0; i--) if (mark(intent(snaps[i])) === here) { snaps = snaps.slice(i + 1); break; }
    if (!snaps.length) { drop(); return null; }
    onServer = structuredClone(remote); base = now;
    let before = null;
    for (const snap of snaps) {
      const j = job(Object.assign(s => { for (const k of Object.keys(s)) delete s[k]; Object.assign(s, structuredClone(snap)); }, {alone: true}), before);
      j.once = true; j.quiet = true; j.settle(); pending.push(j); before = snap;
    }
    return {state: structuredClone(kept.state)};
  }

  return {
    add, flush: () => flush(), restore,
    retry() { retryDelay = 0; return flush(); },
    idle: () => !pending.length && !saving,
    waiting: () => pending.length,
    // The app loaded the server's state itself (manual sync): that is the new rollback point.
    fresh(state) { onServer = structuredClone(state); base = revision(); attempts = []; },
    // Logging out or switching account: nothing more is sent. What is unsaved stays on the device for the next login.
    stop() { stopped = true; timers.clearTimeout(retryTimer); retryTimer = null; pending.forEach(j => j.settle()); pending = []; offline = false; single = false; },
    start() { stopped = false; onServer = null; base = null; attempts = []; flying = null; retryDelay = 0; single = false; told = false; },
  };
}
