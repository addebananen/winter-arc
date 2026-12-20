// The cloud save queue against a small pretend server with revisions, lost answers and its own rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createSaveQueue, refused} from '../src/save-queue.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const fetchError = () => Error('TypeError: Failed to fetch');
const no = text => Object.assign(Error(text), {code: 'P0001'});

function fakeCloud(start, rule = null) {
  const server = {state: structuredClone(start), rev: 1, saves: 0};
  const c = {server, known: 1, net: 'ok', delay: 0, rule,
    revision: () => c.known,
    async load() { if (c.net === 'down') throw fetchError(); c.known = server.rev; return structuredClone(server.state); },
    async save(s) {
      if (c.delay) await sleep(c.delay);
      if (c.net === 'down') throw fetchError();
      if (c.net === 'gateway') throw Error('upstream connect error or disconnect/reset before headers');
      if (c.known !== server.rev) throw no('Revision conflict. Refresh before saving.');
      const refusedBy = c.rule?.(server.state, s); if (refusedBy) throw no(refusedBy);
      server.state = structuredClone(s); server.rev++; server.saves++;
      if (c.net === 'lost') { c.net = 'down'; throw fetchError(); }   // saved, but the answer never arrives
      c.known = server.rev; return structuredClone(s);
    },
    // another device saves
    other(change) { change(server.state); server.rev++; },
  };
  return c;
}
function memory() { const m = new Map(); return {getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k), has: k => m.has(k)}; }
function app(cloud, store = memory(), first = null) {
  const a = {state: first || structuredClone(cloud.server.state), events: [], store};
  a.queue = createSaveQueue({save: cloud.save, load: cloud.load, revision: cloud.revision, get: () => a.state, set: s => { a.state = s; }, normalize: s => s,
    store, key: () => 'unsynced', status: s => a.events.push('status:' + s), refusal: r => a.events.push('refusal:' + (r.silent ? 'silent' : 'heard')), wait: 150, patience: 40});
  a.commit = (mutator, quiet = false) => { const before = structuredClone(a.state); mutator(a.state); const job = a.queue.add(mutator, before); job.quiet = quiet; job.done.catch(() => {}); return job; };
  return a;
}
const count = key => s => { s[key] = (s[key] || 0) + 1; };

test('only a refusal by the server rules counts as refused', () => {
  assert.equal(refused(no('Högst 20 aktiva vanor.')), true);
  assert.equal(refused(fetchError()), false);
  assert.equal(refused(Error('upstream connect error')), false);
  assert.equal(refused(Object.assign(Error('JWT expired'), {code: 'PGRST301'})), false);
  assert.equal(refused(new TypeError('x is undefined')), false, 'a crash is not a refusal by itself, and not "no network" either');
});

test('changes made without a network stay, are kept on the device and are saved on the next try', async () => {
  const c = fakeCloud({n: 0}), a = app(c);
  c.net = 'down';
  const jobs = [a.commit(count('n'), true), a.commit(count('n'), true), a.commit(count('m'), true)];
  await sleep(20);
  assert.deepEqual(a.state, {n: 2, m: 1}); assert.equal(c.server.saves, 0);
  assert.ok(a.events.includes('status:offline')); assert.ok(a.store.has('unsynced'));
  await Promise.all(jobs.map(j => j.done));
  c.net = 'ok'; await a.queue.retry();
  assert.deepEqual(c.server.state, {n: 2, m: 1}); assert.equal(a.store.has('unsynced'), false); assert.equal(a.events.at(-1), 'status:');
  await Promise.all(jobs.map(j => j.saved)); assert.ok(a.queue.idle());
});

test('a gateway error on reconnect keeps everything and tries again', async () => {
  const c = fakeCloud({n: 0}), a = app(c);
  c.net = 'down'; a.commit(count('n'), true); a.commit(count('n'), true); await sleep(20);
  c.net = 'gateway'; await a.queue.retry();
  assert.deepEqual(a.state, {n: 2}); assert.equal(a.events.some(e => e.startsWith('refusal')), false); assert.ok(a.store.has('unsynced'));
  c.net = 'ok'; await a.queue.retry();
  assert.deepEqual(c.server.state, {n: 2});
});

test('a refusal rolls back to the server state and is reported once; a tap during the reload survives', async () => {
  const c = fakeCloud({n: 0}, (old, next) => next.bad ? 'Det där går inte.' : ''), a = app(c);
  const heard = a.commit(s => { s.bad = true; });
  await assert.rejects(heard.done, /går inte/);
  assert.deepEqual(a.state, {n: 0}); assert.deepEqual(a.events.filter(e => e.startsWith('refusal')), ['refusal:heard']);
  a.events.length = 0;
  const origLoad = c.load; c.load = async () => { await sleep(30); return origLoad(); };
  a.commit(s => { s.bad = true; }, true); a.commit(s => { s.bad = true; }, true);
  await sleep(15); const late = a.commit(count('n'), true);   // tapped while the reload after the refusal runs
  await late.saved;
  assert.deepEqual(c.server.state, {n: 1}); assert.deepEqual(a.state, {n: 1});
  assert.deepEqual(a.events.filter(e => e.startsWith('refusal')), ['refusal:silent']);
});

test('a save whose answer was lost is not applied twice when more changes follow', async () => {
  const c = fakeCloud({n: 0}), a = app(c);
  c.net = 'lost'; a.commit(count('n'), true); await sleep(20);
  assert.deepEqual(c.server.state, {n: 1}, 'the first change landed');
  a.commit(count('n'), true); a.commit(count('m'), true); await sleep(20);
  c.net = 'ok'; await a.queue.retry();
  assert.deepEqual(c.server.state, {n: 2, m: 1}); assert.deepEqual(a.state, {n: 2, m: 1});
  assert.equal(a.events.some(e => e.startsWith('refusal')), false);
});

test('another device saved in between: the changes are added on top of its state', async () => {
  const c = fakeCloud({n: 0}), a = app(c);
  c.other(s => { s.theirs = 'kept'; });
  await a.commit(count('n'), true).saved;
  assert.deepEqual(c.server.state, {n: 1, theirs: 'kept'}); assert.deepEqual(a.state, {n: 1, theirs: 'kept'});
});

test('a change that no longer applies after a conflict is rolled back, not taken for "no network"', async () => {
  const c = fakeCloud({habits: {a: 1}}), a = app(c);
  c.other(s => { delete s.habits.a; s.habits.b = 1; });
  const edit = a.commit(s => { if (!s.habits.a) throw new TypeError("Cannot set properties of undefined"); s.habits.a = 2; });
  await assert.rejects(edit.done);
  assert.deepEqual(c.server.state, {habits: {b: 1}}, 'the other device\'s state is untouched');
  assert.deepEqual(a.state, {habits: {b: 1}}); assert.equal(a.events.includes('status:offline'), false);
});

// The server only accepts a finished workout whose sets equal the active workout it already holds (supabase/007).
const workoutRule = (old, next) => next.finished && !old.finished && JSON.stringify(next.sets) !== JSON.stringify(old.sets) ? 'Starta och logga passet innan du sparar.' : '';
const finish = Object.assign(s => { s.finished = true; }, {alone: true});

test('sets and the finish of a workout never travel in one save', async () => {
  const c = fakeCloud({sets: [], finished: false}, workoutRule), a = app(c);
  c.net = 'down';
  a.commit(s => { s.sets.push(1); }, true); a.commit(s => { s.sets.push(2); }, true); a.commit(finish); a.commit(count('after'), true);
  await sleep(20); c.net = 'ok'; await a.queue.retry();
  assert.deepEqual(c.server.state, {sets: [1, 2], finished: true, after: 1}); assert.equal(c.server.saves, 3);
  assert.equal(a.events.some(e => e.startsWith('refusal')), false);
  // also online, inside one slow round trip
  const c2 = fakeCloud({sets: [], finished: false}, workoutRule), b = app(c2); c2.delay = 30;
  b.commit(s => { s.sets.push(1); }, true); b.commit(s => { s.sets.push(2); }, true); await b.commit(finish).saved;
  assert.deepEqual(c2.server.state, {sets: [1, 2], finished: true});
});

test('after a restart the unsaved changes are saved in the same steps', async () => {
  const c = fakeCloud({sets: [], finished: false}, workoutRule), a = app(c);
  c.net = 'down'; a.commit(s => { s.sets.push(1); }, true); a.commit(finish); await sleep(20);
  a.queue.stop();   // the app is closed
  c.net = 'ok';
  const b = app(c, a.store, {}), remote = await c.load(), back = b.queue.restore(remote);
  assert.deepEqual(back.state, {sets: [1], finished: true}); b.state = back.state;
  await b.queue.flush();
  assert.deepEqual(c.server.state, {sets: [1], finished: true}); assert.equal(c.server.saves, 2); assert.equal(b.store.has('unsynced'), false);
});

test('a restored snapshot never overwrites what another device saved', async () => {
  const c = fakeCloud({n: 0}), a = app(c);
  c.net = 'down'; a.commit(count('n'), true); await sleep(20); a.queue.stop(); c.net = 'ok';
  // the server moved on before the restart: the snapshot is given up, and the app is told
  c.other(s => { s.theirs = 1; });
  const b = app(c, a.store, {}); let remote = await c.load();
  assert.deepEqual(b.queue.restore(remote), {dropped: true}); assert.equal(b.store.has('unsynced'), false);
  // the server moves on between the restart and the first save
  const c2 = fakeCloud({n: 0}), a2 = app(c2);
  c2.net = 'down'; a2.commit(count('n'), true); await sleep(20); a2.queue.stop(); c2.net = 'ok';
  const b2 = app(c2, a2.store, {}); remote = await c2.load(); b2.state = b2.queue.restore(remote).state;
  c2.other(s => { s.theirs = 1; });
  await b2.queue.flush();
  assert.deepEqual(c2.server.state, {n: 0, theirs: 1}); assert.deepEqual(b2.state, {n: 0, theirs: 1});
  assert.deepEqual(b2.events.filter(e => e.startsWith('refusal')), ['refusal:silent']);
});

test('a hanging save lets the caller go on, counts as no network, and is not applied twice when it lands late', async () => {
  const c = fakeCloud({n: 0}), a = app(c);
  c.delay = 400;
  const job = a.commit(count('n')); const t = Date.now(); await job.done;
  assert.ok(Date.now() - t < 200, 'the caller is not held for the whole save');
  await sleep(200); assert.ok(a.events.includes('status:offline'), 'timed out');
  a.commit(count('m'), true);
  await sleep(300);   // the first save lands late, on its own
  c.delay = 0; await a.queue.retry(); await sleep(450); await a.queue.retry();
  assert.deepEqual(c.server.state, {n: 1, m: 1}); assert.deepEqual(a.state, {n: 1, m: 1});
});

test('after stop nothing more is sent, and the unsaved changes stay on the device', async () => {
  const c = fakeCloud({n: 0}), a = app(c);
  c.net = 'down'; a.commit(count('n'), true); await sleep(20);
  a.queue.stop(); c.net = 'ok'; await a.queue.retry(); await sleep(20);
  assert.equal(c.server.saves, 0); assert.ok(a.store.has('unsynced')); assert.equal(a.queue.waiting(), 0);
});
