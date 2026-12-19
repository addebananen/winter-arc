import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import * as D from '../src/domain.js';
import * as S from '../src/strength.js';
import {translate} from '../src/i18n.js';
import {isDirty} from '../src/sheet-swipe.js';

const base = () => { const s = D.blankState('2026-11-09'); D.normalizeState(s); s.profile.weight = 80; return s; };

test('a new exercise gets as many set rows as last time, with the same set types, and empty values', () => {
  const s = base();
  S.startWorkout(s, '2026-11-09', ['bench'], 100000);
  s.strength.active.exercises[0].sets = [{kg: 40, reps: 8, done: true, type: 'warmup'}, {kg: 80, reps: 5, done: true}, {kg: 80, reps: 5, done: true}, {kg: 70, reps: 8, done: true, type: 'drop'}, {kg: 0, reps: 0, done: false}];
  S.finishWorkout(s, 100000 + 30 * 60000);
  S.startWorkout(s, '2026-11-10', [], 200000);
  S.addExercise(s, 'bench');
  assert.deepEqual(s.strength.active.exercises[0].sets, [
    {kg: 0, reps: 0, done: false, type: 'warmup'}, {kg: 0, reps: 0, done: false}, {kg: 0, reps: 0, done: false}, {kg: 0, reps: 0, done: false, type: 'drop'},
  ]);
  // An exercise never done before starts with one row, as before.
  S.addExercise(s, 'row');
  assert.equal(s.strength.active.exercises[1].sets.length, 1);
});

test('pre-filled rows never exceed the six sets the server accepts', () => {
  const s = base();
  S.startWorkout(s, '2026-11-09', ['bench'], 100000);
  s.strength.active.exercises[0].sets = Array.from({length: 6}, () => ({kg: 60, reps: 5, done: true}));
  S.finishWorkout(s, 100000 + 40 * 60000);
  S.startWorkout(s, '2026-11-10', [], 200000);
  S.addExercise(s, 'bench');
  assert.equal(s.strength.active.exercises[0].sets.length, 6);
});

test('a sheet counts as changed only when a field differs from how it opened', () => {
  const {window} = new JSDOM(`<div class="modal"><input name="a" value="x"><textarea name="b"></textarea><select name="c"><option>1</option><option selected>2</option></select><input type="checkbox" name="d"><input type="hidden" name="e" value="1"></div>`);
  const root = window.document.querySelector('.modal');
  assert.equal(isDirty(root), false);
  root.querySelector('[name=e]').value = '2';
  assert.equal(isDirty(root), false, 'hidden fields are not typed by the user');
  root.querySelector('[name=b]').value = 'Kallbad';
  assert.equal(isDirty(root), true);
  root.querySelector('[name=b]').value = '';
  root.querySelector('[name=c]').selectedIndex = 0;
  assert.equal(isDirty(root), true);
  root.querySelector('[name=c]').selectedIndex = 1;
  root.querySelector('[name=d]').checked = true;
  assert.equal(isDirty(root), true);
});

test('English counts take the singular for a goal of one, and deadlines translate their date', () => {
  assert.equal(translate('1 / 1 pass', 'en'), '1 / 1 workout');
  assert.equal(translate('0 / 3 pass', 'en'), '0 / 3 workouts');
  assert.equal(translate('Till 20 dec.', 'en'), 'Until 20 Dec');
  assert.equal(translate('Till 3 mars', 'en'), 'Until 3 March');
});
