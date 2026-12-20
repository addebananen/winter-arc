// Cloud save queue. A change is already on screen when it gets here; the queue saves it in the background.
//
// - Changes are sent in order, in batches. A job marked `alone` (finishing a workout) travels in a save of its
//   own, because the server compares it with the workout it already holds (supabase/007).
// - No network, a timeout or a gateway error keeps the changes: they are stored on the device (also over a
//   restart) and retried with a growing pause, and at once when the app asks (`retry`, on the `online` event).
// - Only a refusal by the server's own rules, or a change that no longer applies, is rolled back, and the
//   app is told once (`refusal`).
// - A save whose answer was lost is recognised on the next try, so nothing is applied twice.
import {intent} from './save-recovery.js';

// Postgres classes raised by the save itself (P0001 from `raise exception`, bad data, broken rules) and
// PostgREST's "no such function". Everything else (no code, 5xx, an expired token) may work on the next try.
const REFUSED = /^(P0|22|23|42|PGRST2)/;
export const refused = e => !!e && (e.replay === true || REFUSED.test(String(e.code || '')));
const conflict = e => /revision|conflict/i.test(e?.message || '');
const replayError = e => { try { e.replay = true; return e; } catch { return Object.assign(Error(String(e)), {replay: true}); } };

export function createSaveQueue({
  save, load, revision = () => null,     // the cloud: save(state) → saved state, load() → state, revision() → number
  get, set, normalize,                   // the app's state: read it, replace it, tidy it after a change
  adopt = s => set(s),                   // make a freshly loaded state the app's state (with the app's own start-up steps)
  store = null, key = () => 'arc-unsynced',
  status = () => {}, changed = () => {}, refusal = () => {},
  wait = 15000, patience = 4000, timers = globalThis,
}) {
  let pending = [], onServer = null, saving = null, retryTimer = null, retryDelay = 0, offline = false, attempts = [], stopped = false;

  // ---------- kept on the device ----------
  // The states at the cuts between saves come first, then the state as it is now: saved in that order after a restart.
  const keep = () => {
    if (!store) return;
    const steps = pending.slice(1).filter(j => j.cut && j.before).map(j => j.before);
    try { store.setItem(key(), JSON.stringify({rev: revision(), steps, state: get()})); } catch {}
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
    j.ok = () => { j.settle(); saved(); };
    j.no = e => { if (!j.settled) { j.settled = true; j.heard = true; reject(e); } lost(e); };
    return j;
  }

  // A change made by `mutator`, already applied to the app's state. `before` is the state just before it.
  function add(mutator, before) {
    if (!onServer) onServer = before;
    const j = job(mutator, before);
    pending.push(j); keep();
    if (offline) j.settle(); else { status('saving'); timers.setTimeout(j.settle, patience); }
    flush();
    return j;
  }

  const nextSlice = () => {
    if (pending[0].alone) return [pending[0]];
    const cut = pending.findIndex(j => j.alone);
    return cut < 0 ? pending.slice() : pending.slice(0, cut);
  };
  const replay = (state, jobs) => { for (const j of jobs) { j.mutator(state); normalize(state); } return state; };

  // A save that failed without a clear no may still have landed: remember what it held.
  const remember = (candidate, jobs) => { attempts = [...attempts.slice(-4), {intent: intent(candidate), jobs: jobs.slice()}]; };
  async function trySave(candidate, jobs, token) {
    try { return await save(candidate); }
    catch (error) { if (!token.dead && !conflict(error) && !refused(error)) remember(candidate, jobs); throw error; }
  }
  async function send(candidate, slice, token) {
    try { return await trySave(candidate, slice, token); }
    catch (error) {
      if (token.dead || !conflict(error)) throw error;
      // Someone saved in between: this device earlier (the answer was lost), or another device.
      const latest = await load();
      if (token.dead || !latest) throw error;
      const now = intent(latest);
      if (now === intent(candidate)) return latest;
      const landed = [...attempts].reverse().find(a => a.intent === now), missing = landed ? slice.filter(j => !landed.jobs.includes(j)) : slice;
      if (missing.some(j => j.once)) throw replayError(Error('Osparade ändringar från förra gången kunde inte sparas.'));
      try { replay(latest, missing); } catch (e) { throw replayError(e); }
      return await trySave(latest, slice, token);
    }
  }
  // A request that hangs on a dead connection counts as no network; what it had in flight may still land.
  function inTime(candidate, slice) {
    const token = {dead: false};
    let timer;
    return Promise.race([
      send(candidate, slice, token),
      new Promise((_, rej) => { timer = timers.setTimeout(() => { token.dead = true; remember(candidate, slice); rej(Error('Save timed out')); }, wait); }),
    ]).finally(() => timers.clearTimeout(timer));
  }

  function flush() {
    if (saving) return saving;
    if (stopped || !pending.length) return Promise.resolve();
    timers.clearTimeout(retryTimer); retryTimer = null;
    saving = run().finally(() => { saving = null; if (pending.length && !retryTimer && !stopped) flush(); });
    return saving;
  }

  async function run() {
    let clashes = 0;
    while (pending.length && !stopped) {
      const slice = nextSlice();
      let candidate, saved;
      // Everything waiting fits in one save: send what is on screen. Otherwise build the save from the server's state.
      try { candidate = slice.length === pending.length ? structuredClone(get()) : replay(structuredClone(onServer), slice); }
      catch (e) { return rollBack(replayError(e)); }
      try { saved = await inTime(candidate, slice); }
      catch (e) {
        if (stopped) return;
        // Another device saved again while this one was catching up: go round once more.
        if (conflict(e) && !e.replay && clashes++ < 3) continue;
        if (refused(e) && !conflict(e)) return rollBack(e);
        offline = true; status('offline'); keep(); pending.forEach(j => j.settle());
        retryDelay = Math.min(60000, Math.max(3000, retryDelay * 2));
        retryTimer = timers.setTimeout(() => { retryTimer = null; flush(); }, retryDelay);
        changed(); return;
      }
      if (stopped) return;
      pending.splice(0, slice.length); attempts = []; offline = false; retryDelay = 0; onServer = structuredClone(saved);
      // On screen: what the server has now, plus what is still waiting.
      const dropped = [];
      for (const j of pending) { try { j.mutator(saved); normalize(saved); } catch (e) { dropped.push(j); } }
      if (dropped.length) pending = pending.filter(j => !dropped.includes(j));
      set(saved); slice.forEach(j => j.ok());
      if (dropped.length) { const silent = dropped.some(j => j.quiet || j.settled); dropped.forEach(j => j.no(replayError(Error('Ändringen gick inte att spara.')))); refusal({before: get(), silent}); }
      if (pending.length) { keep(); status('saving'); } else { drop(); status(''); }
      changed();
    }
  }

  // The server said no. Show its latest state (or the last saved one) with what was tapped meanwhile on top.
  async function rollBack(error) {
    const lost = pending.splice(0), before = get();
    attempts = [];
    let fresh = null;
    try { fresh = await load(); } catch {}
    if (stopped) { lost.forEach(j => j.settle()); return; }
    if (fresh) adopt(fresh); else if (onServer) set(structuredClone(onServer));
    const state = get();
    onServer = structuredClone(state);
    const late = pending; pending = [];
    for (const j of late) { try { j.mutator(state); normalize(state); pending.push(j); } catch (e) { j.no(replayError(e)); } }
    set(state); offline = false;
    if (pending.length) keep(); else drop();
    const silent = lost.some(j => j.quiet || j.settled);
    lost.forEach(j => j.no(error));
    status(fresh ? '' : 'failed');
    refusal({before, silent, error});
    changed();
  }

  // After a restart: changes that never reached the server are put back, if the server has not moved on since.
  // Returns {state} to show, {dropped: true} when they had to be given up, or null.
  function restore(remote) {
    const kept = read();
    if (!kept?.state) return null;
    if (!remote || kept.rev == null || kept.rev !== revision()) { drop(); return {dropped: !!remote && intent(kept.state) !== intent(remote)}; }
    onServer = structuredClone(remote);
    let before = null;
    for (const snap of [...(kept.steps || []), kept.state]) {
      const j = job(Object.assign(s => { for (const k of Object.keys(s)) delete s[k]; Object.assign(s, structuredClone(snap)); }, {alone: true}), before);
      j.once = true; j.quiet = true; j.settle(); pending.push(j); before = snap;
    }
    return {state: structuredClone(kept.state)};
  }

  return {
    add, flush, restore,
    retry() { retryDelay = 0; return flush(); },
    idle: () => !pending.length && !saving,
    waiting: () => pending.length,
    // The app loaded the server's state itself (manual sync): that is the new rollback point.
    fresh(state) { onServer = structuredClone(state); attempts = []; },
    // Logging out or switching account: nothing more is sent. What is unsaved stays on the device for the next login.
    stop() { stopped = true; timers.clearTimeout(retryTimer); retryTimer = null; pending.forEach(j => j.settle()); pending = []; offline = false; },
    start() { stopped = false; onServer = null; attempts = []; retryDelay = 0; },
  };
}
