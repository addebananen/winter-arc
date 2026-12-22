// Offline start (src/cloud.js): with no network the app opens to the last state this phone loaded or saved.
import test from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k)};
const cloud = await import('../src/cloud.js');

test('network failures count as offline, refusals do not', () => {
  assert.ok(cloud.isOffline(new TypeError('Failed to fetch')));
  assert.ok(cloud.isOffline(new TypeError('Load failed')));
  assert.ok(cloud.isOffline(Error('Save timed out')));
  assert.equal(cloud.isOffline(Object.assign(Error('Ogiltig vana.'), {code: 'P0001'})), false);
});

test('the cached account, state, revision and feature flags come back', () => {
  assert.equal(cloud.offlineStart(), null, 'nothing cached yet');
  store.set('arc-cloud-cache', JSON.stringify({uid: 'u1', user: {id: 'u1', created_at: '2026-11-07T12:00:00Z'}, revision: 41, payload: {habits: [], profile: {name: 'Adrian'}}, flags: {trainingReady: true, trainingVersion: 24, lateCheckinReady: true}}));
  const state = cloud.offlineStart();
  assert.equal(state.profile.name, 'Adrian');
  assert.equal(cloud.user.id, 'u1');
  assert.equal(cloud.currentRevision(), 41);
  assert.equal(cloud.trainingVersion, 24);
  assert.equal(cloud.lateCheckinReady, true);
});

test('a cache from another account is never used', async () => {
  store.set('arc-cloud-cache', JSON.stringify({uid: 'someone-else', user: {id: 'someone-else'}, revision: 3, payload: {habits: []}}));
  assert.equal(cloud.offlineStart(), null);
});
