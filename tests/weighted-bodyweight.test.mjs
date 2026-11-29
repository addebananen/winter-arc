// Extra weight on bodyweight exercises (pull-ups, dips, push-ups ...). The rank counts the total weight:
// body weight + extra, turned into the reps you would manage with body weight alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../src/strength.js';

const state = (bodyweight, sets, id = 'pullup') => ({expedition: {start: '2026-11-01'}, profile: {weight: bodyweight}, strength: {active: null, sessions: [{id: 'w', date: '2026-11-20', finishedAt: 1, bodyweight, exercises: [{id, sets}]}]}});

test('which exercises can carry extra weight', () => {
  for (const id of ['pullup', 'chinup', 'dip', 'close-dip', 'pushup', 'diamond']) assert.ok(S.weighted(S.liftById[id]), id);
  for (const id of ['bench', 'situp', 'plank', 'hang', 'worlds-greatest']) assert.ok(!S.weighted(S.liftById[id]), id);
  assert.ok(!S.weighted(S.lifts.find(e => e.skillTree)), 'skill tree levels have their own rules');
});

test('extra weight counts as the total weight lifted and lifts the rank', () => {
  assert.equal(S.weightedReps(5, 80, 0), 5, 'no extra weight: plain reps');
  assert.equal(S.weightedReps(5, 0, 20), 5, 'unknown body weight: plain reps');
  assert.equal(S.weightedReps(5, 80, 20), 11.4);
  assert.ok(S.weightedReps(5, 80, 40) > S.weightedReps(5, 80, 20));
  assert.ok(S.weightedReps(5, 100, 20) < S.weightedReps(5, 80, 20), 'the same extra weight counts more for a lighter person');
  const plain = S.exerciseRecord(state(80, [{kg: 0, reps: 5, done: true}]), 'pullup');
  const loaded = S.exerciseRecord(state(80, [{kg: 20, reps: 5, done: true}]), 'pullup');
  assert.equal(plain.level, 2);
  assert.equal(loaded.best, 11.4);
  assert.equal(loaded.level, 4, '5 reps with +20 kg at 80 kg ranks like 11 strict pull-ups');
});

test('a weighted set keeps its extra kg, other bodyweight exercises do not', () => {
  const s = {expedition: {start: '2026-11-01'}, profile: {weight: 80}, strength: {active: null, sessions: []}};
  S.startWorkout(s, '2026-11-29', ['pullup', 'situp']);
  S.logStrengthSet(s, 'pullup', 0, 15, 6);
  S.logStrengthSet(s, 'situp', 0, 10, 20);
  assert.equal(s.strength.active.exercises[0].sets[0].kg, 15);
  assert.equal(s.strength.active.exercises[1].sets[0].kg, 0);
});
