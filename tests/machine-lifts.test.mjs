// Machine exercises added with migration 039 (Maskinrodd / Machine row).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {machineLifts} from '../src/strength-catalog-machines.js';
import * as S from '../src/strength.js';
import {hasFigure} from '../src/figure.js';
import {workoutVersion} from '../src/skills.js';
import {translate} from '../src/i18n.js';

test('machine row is in the catalog, animated, waits for 039 and matches the migration', () => {
  const row = S.liftById['machine-row'];
  assert.ok(row);
  assert.equal(translate(row.name, 'en'), 'Machine row');
  assert.equal(row.equipment, 'Maskin');
  assert.equal(row.muscle, 'Rygg');
  assert.ok(hasFigure(row));
  assert.equal(workoutVersion('machine-row'), 39);
  assert.match(row.aliases, /Machine Row/);
  const sql = readFileSync(new URL('../supabase/039_machine_row.sql', import.meta.url), 'utf8');
  assert.deepEqual(JSON.parse(sql.match(/jsonb_array_elements\('(.*)'::jsonb\)/)[1].replaceAll("''", "'")), machineLifts);
});
