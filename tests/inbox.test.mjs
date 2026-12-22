// Notification centre (src/inbox.js): what shows up, how it is grouped and what the bell counts.
import test from 'node:test';
import assert from 'node:assert/strict';
import {inboxItems, isNew, unreadCount, nameList, postNoun} from '../src/inbox.js';

const now = Date.parse('2026-12-22T18:00:00Z'), ago = h => new Date(now - h * 3600e3).toISOString();
const members = [{user_id: 'me', display_name: 'Adrian'}, {user_id: 'maya', display_name: 'Maya', trained_today: true}, {user_id: 'noah', display_name: 'Noah'}];
const posts = [
  {id: 'p1', user_id: 'me', body: 'Styrkepass klart · 6 set · 40 min · 2026-12-22', created_at: ago(2), reactions: [{user_id: 'maya', kind: 'fire'}, {user_id: 'noah', kind: 'fire'}, {user_id: 'me', kind: 'clap'}], photoReactions: [{user_id: 'noah', created_at: ago(1)}]},
  {id: 'p2', user_id: 'me', body: 'Bra dag', created_at: ago(24 * 9), reactions: [{user_id: 'maya', kind: 'heart'}]},
  {id: 'p3', user_id: 'maya', body: 'Löpning klart · 5 km · 27 min · 2026-12-22', created_at: ago(1), reactions: [{user_id: 'me', kind: 'fire'}]},
];

test('reactions on your own recent posts are grouped per post, without your own', () => {
  const items = inboxItems({posts, members, selfId: 'me', now}).filter(i => i.kind === 'reaction');
  assert.equal(items.length, 1, 'old posts and other people\'s posts are left out');
  assert.deepEqual(items[0].names, ['Noah', 'Maya']);
  assert.deepEqual(items[0].emoji, ['fire']);
  assert.equal(items[0].photos, 1);
  assert.equal(items[0].noun, 'ditt pass');
});

test('the bell counts news until seen, and things to do until they are done', () => {
  const items = inboxItems({posts, members, selfId: 'me', quests: [{id: 'three', name: 'Bygg momentum'}], rewardReady: true, active: {minutes: 12}, now});
  const seen = new Set();
  assert.equal(unreadCount(items, seen), 4, 'quest, reward, reactions, squad; the running workout is not counted');
  for (const i of items) for (const p of i.parts || []) seen.add(p);
  assert.equal(unreadCount(items, seen), 2);
  assert.ok(items.filter(i => i.sticky).every(i => isNew(i, seen)));
  const more = inboxItems({posts: [{...posts[0], reactions: [...posts[0].reactions, {user_id: 'maya', kind: 'party'}]}], members, selfId: 'me', now});
  assert.equal(unreadCount(more, seen), 1, 'a new reaction on a seen post is news again');
});

test('streak reminders only in the evening and only with a streak to lose', () => {
  const base = {posts: [], members: [], selfId: 'me', now};
  assert.equal(inboxItems({...base, habitStreak: 5, perfectToday: false, hour: 12}).length, 0);
  assert.equal(inboxItems({...base, habitStreak: 5, perfectToday: false, hour: 19})[0].key, 'streak-habits');
  assert.equal(inboxItems({...base, habitStreak: 0, perfectToday: false, hour: 19}).length, 0);
  assert.equal(inboxItems({...base, streak: {tone: 'risk', days: 4}})[0].key, 'streak-training');
});

test('names and post words', () => {
  assert.deepEqual(nameList(['Maya']), {names: 'Maya', more: 0, and: ''});
  assert.deepEqual(nameList(['Maya', 'Noah']), {names: 'Maya', more: 0, and: 'Noah'});
  assert.deepEqual(nameList(['Maya', 'Noah', 'Elliot', 'Sam']), {names: 'Maya, Noah', more: 2, and: ''});
  assert.equal(postNoun({body: 'Löpning klart · 5 km · 27 min · 2026-12-22'}), 'din löptur');
  assert.equal(postNoun({body: 'Klar · Läs en bok · 10 / 10 · 2026-12-22'}), 'din vana');
  assert.equal(postNoun({body: 'Styrkepass klart', workout: {kind: 'strength'}}), 'ditt pass');
  assert.equal(postNoun({body: 'Hej'}), 'ditt inlägg');
});
