// Migration 040: delete_my_account() removes everything stored about the user (GDPR right to erasure),
// hands squads they created to the next member and keeps everyone else's data.
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../src/domain.js';
import * as SC from '../src/schema.js';

test('deleting an account removes all of its data and nothing of anyone else (040)', async () => {
  const db = new PGlite(); await db.waitReady;
  try {
    await db.exec(`create role anon;create role authenticated;create schema auth;create schema storage;create schema extensions;
    create table auth.users(id uuid primary key,created_at timestamptz default '2026-11-07T12:00:00Z');
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create function extensions.gen_random_bytes(n integer) returns bytea language sql volatile as $$select decode(substr(repeat(md5(random()::text),4),1,n*2),'hex')$$;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);
    create function storage.foldername(text) returns text[] language sql immutable as $$select string_to_array($1,'/')$$;
    alter table storage.objects enable row level security;
    grant usage on schema public,auth,storage to authenticated;
    grant select,insert,delete on storage.objects to authenticated;`);
    const dir = new URL('../supabase/', import.meta.url);
    for (const f of (await readdir(dir)).filter(f => /^0\d\d_.*\.sql$/.test(f) && f < '028').sort()) {
      let sql = await readFile(new URL(f, dir), 'utf8');
      if (f.startsWith('001')) sql = sql.replace('create extension if not exists pgcrypto with schema extensions;', '');
      await db.exec(sql);
    }
    for (const f of ['028_schema_status', '031_squad_feed_choice', '040_delete_account']) await db.exec(await readFile(new URL(f + '.sql', dir), 'utf8'));
    assert.ok(SC.MIGRATIONS.includes('040_delete_account'));
    const [A, B, C, L] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444'];
    await db.query('insert into auth.users(id) values($1),($2),($3),($4)', [A, B, C, L]);
    const as = async uid => { await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [uid]); await db.exec('set role authenticated'); };
    for (const id of [A, B, C, L]) { await as(id); await db.query('select public.save_arc_state($1::jsonb,0)', [JSON.stringify(D.normalizeState(D.blankState(), '2026-11-07T12:00:00Z'))]); }
    // A creates a squad that B joins, and a squad of their own; L is alone in a squad.
    await as(A); const squad = (await db.query("select public.create_squad('Northbound') id")).rows[0].id;
    const code = (await db.query('select public.get_squad_code($1) c', [squad])).rows[0].c;
    await as(B); await db.query('select public.join_squad($1)', [code]);
    await as(L); const lonely = (await db.query("select public.create_squad('Ensam') id")).rows[0].id;
    await db.exec('reset role');
    const post = (await db.query("insert into public.posts(squad_id,user_id,body) values($1,$2,'A:s inlägg') returning id", [squad, A])).rows[0].id;
    const postB = (await db.query("insert into public.posts(squad_id,user_id,body) values($1,$2,'B:s inlägg') returning id", [squad, B])).rows[0].id;
    await db.query("insert into public.reactions(post_id,user_id,kind) values($1,$2,'fire'),($3,$4,'fire')", [postB, A, post, B]);
    await db.query("insert into public.missions(squad_id,created_by,name,target,deadline) values($1,$2,'100 pass',100,current_date)", [squad, A]);
    await db.query("insert into public.friendships(requester,addressee,status) values($1,$2,'accepted')", [A, C]);
    // Anonymous visitors cannot delete anything.
    await db.query("select set_config('request.jwt.claim.sub','',false)"); await db.exec('set role authenticated');
    await assert.rejects(db.query('select public.delete_my_account()'), /Logga in/);
    await as(A); await db.query('select public.delete_my_account()'); await db.exec('reset role');
    // No row anywhere in public or auth still mentions A.
    const cols = (await db.query("select table_schema s,table_name t,column_name c from information_schema.columns where table_schema in ('public','auth') and data_type='uuid'")).rows;
    for (const {s, t, c} of cols) {
      const n = (await db.query(`select count(*)::int n from ${s}.${t} where ${c}=$1`, [A])).rows[0].n;
      assert.equal(n, 0, `${s}.${t}.${c} still has the deleted user`);
    }
    const q = (await db.query('select created_by from public.squads where id=$1', [squad])).rows[0];
    assert.equal(q.created_by, B, 'the squad goes to the member who joined next');
    assert.equal((await db.query('select created_by from public.missions where squad_id=$1', [squad])).rows[0].created_by, B);
    assert.equal((await db.query('select count(*)::int n from public.posts where id=$1', [postB])).rows[0].n, 1, 'other members keep their posts');
    assert.equal((await db.query('select count(*)::int n from public.user_states where user_id=$1', [B])).rows[0].n, 1);
    assert.equal((await db.query('select count(*)::int n from public.squads where id=$1', [lonely])).rows[0].n, 1, 'other squads are untouched');
    // Someone alone in their squad takes the squad with them.
    await as(L); await db.query('select public.delete_my_account()'); await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int n from public.squads where id=$1', [lonely])).rows[0].n, 0);
  } finally { await db.close(); }
});

test('the delete confirmation accepts RADERA or DELETE in any case, and nothing else', async () => {
  const {confirmed, privacyHTML} = await import('../src/account-ui.js');
  for (const ok of ['RADERA', 'radera ', 'Delete']) assert.ok(confirmed(ok), ok);
  for (const no of ['', 'radera konto', 'ja', 'DEL']) assert.ok(!confirmed(no), no);
  assert.match(privacyHTML({contact: 'hej@example.com'}), /mailto:hej@example\.com/);
  assert.doesNotMatch(privacyHTML(), /mailto/);
});
