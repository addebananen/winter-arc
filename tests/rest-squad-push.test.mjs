// Migration 041: a rest alert booked for when the rest timer ends, and a notification to squad mates
// when someone finishes a workout. Both go through the outbox from 037.
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../src/domain.js';

test('rest and squad push notifications (041)',async t=>{
 const db=new PGlite();await db.waitReady;
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;create schema storage;create schema extensions;
  create table auth.users(id uuid primary key,created_at timestamptz default '2026-11-07T12:00:00Z');
  create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
  create function extensions.gen_random_bytes(n integer) returns bytea language sql volatile as $$select decode(substr(repeat(md5(random()::text),4),1,n*2),'hex')$$;
  create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
  create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);
  create function storage.foldername(text) returns text[] language sql immutable as $$select string_to_array($1,'/')$$;
  alter table storage.objects enable row level security;
  grant usage on schema public,auth,storage to authenticated,service_role;
  grant select,insert,delete on storage.objects to authenticated;`);
  const dir=new URL('../supabase/',import.meta.url);
  for(const f of (await readdir(dir)).filter(f=>/^0\d\d_.*\.sql$/.test(f)&&f!=='030_push_schedule.sql').sort()){let sql=await readFile(new URL(f,dir),'utf8');if(f.startsWith('001'))sql=sql.replace('create extension if not exists pgcrypto with schema extensions;','');await db.exec(sql);}
  const [a,b,c]=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333'];
  await db.query('insert into auth.users(id) values($1),($2),($3)',[a,b,c]);
  const as=async uid=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid]);await db.exec('set role authenticated');};
  for(const [id,name] of [[a,'Adrian'],[b,'Maya'],[c,'Noah']]){await as(id);const s=D.normalizeState(D.blankState(),'2026-11-07T12:00:00Z');s.profile.name=name;await db.query('select public.save_arc_state($1::jsonb,0)',[JSON.stringify(s)]);}
  await as(a);const squad=(await db.query("select public.create_squad('Northbound') id")).rows[0].id,code=(await db.query('select public.get_squad_code($1) code',[squad])).rows[0].code;
  for(const u of [b,c]){await as(u);await db.query('select public.join_squad($1)',[code]);}
  const sub=async(uid,n,lang)=>{await as(uid);await db.query("select public.save_push_subscription($1,'"+'p'.repeat(30)+"','"+'k'.repeat(12)+"',19,$2)",['https://push.example/'+n,lang]);};
  await sub(a,'a','sv');await sub(b,'b','en');
  const due=async()=>{await db.exec('reset role');await db.exec('set role service_role');try{return (await db.query('select * from public.push_outbox_due()')).rows;}finally{await db.exec('reset role');}};
  const backdate=async s=>{await db.exec('reset role');await db.query(`update public.push_outbox set send_after=now()-interval '${s} seconds' where category='rest' and sent_at is null`);};

  await t.test('a rest alert waits until the rest is over, then goes out once',async()=>{
   await as(a);await db.query('select public.schedule_rest_push(90)');
   assert.equal((await due()).length,0,'not before the rest ends');
   await backdate(1);const rows=await due();assert.equal(rows.length,1);assert.equal(rows[0].title,'Vilan är slut 💪');assert.equal(rows[0].kind,'rest');assert.equal(rows[0].url,'./#training');
   assert.equal((await due()).length,0,'sent only once');
  });
  await t.test('a new rest replaces the old one, cancel removes it, and late alerts are dropped',async()=>{
   await as(a);await db.query('select public.schedule_rest_push(60)');await db.query('select public.schedule_rest_push(120)');
   await db.exec('reset role');assert.equal((await db.query("select count(*)::int n from public.push_outbox where category='rest' and sent_at is null")).rows[0].n,1);
   await as(a);await db.query('select public.cancel_rest_push()');await backdate(1);assert.equal((await due()).length,0);
   await as(a);await db.query('select public.schedule_rest_push(60)');await backdate(300);assert.equal((await due()).length,0,'five minutes late is too late');
   await as(a);await db.query('select public.schedule_rest_push(1)');await db.query('select public.schedule_rest_push(5000)');await backdate(1);assert.equal((await due()).length,0,'odd lengths are ignored');
  });
  await t.test('no alert is booked without notifications on',async()=>{
   await as(c);await db.query('select public.schedule_rest_push(60)');await db.exec('reset role');
   assert.equal((await db.query('select count(*)::int n from public.push_outbox where user_id=$1',[c])).rows[0].n,0);
  });
  await t.test('a finished workout tells squad mates once a day, in their language',async()=>{
   await db.exec('reset role');await db.query("insert into public.posts(squad_id,user_id,body) values($1,$2,'Styrkepass klart · 6 set · 40 min · 2026-12-22')",[squad,c]);
   let rows=await due();assert.equal(rows.length,2);
   const en=rows.find(r=>r.endpoint.endsWith('/b')),sv=rows.find(r=>r.endpoint.endsWith('/a'));
   assert.equal(en.title,'Noah just trained 💪');assert.equal(en.body,'Finished a strength workout. Send a cheer in the squad.');assert.equal(sv.title,'Noah har tränat 💪');assert.equal(sv.url,'./#squad/feed');
   await db.query("insert into public.posts(squad_id,user_id,body) values($1,$2,'Löpning klart · 5 km · 27 min · 2026-12-22')",[squad,c]);
   assert.equal((await due()).length,0,'one per squad mate and day');
   await db.query("insert into public.posts(squad_id,user_id,body) values($1,$2,'Klar · Läs en bok · 10 / 10 · 2026-12-22'),($1,$2,'Bra dag idag')",[squad,b]);
   assert.equal((await due()).length,0,'habits and thoughts do not notify');
  });
  await t.test('the squad switch stops squad notifications but not rest alerts',async()=>{
   await as(b);await db.query('select public.set_push_squad(false)');await db.query('select public.set_push_reactions(false)');
   await db.exec('reset role');await db.query("insert into public.posts(squad_id,user_id,body) values($1,$2,'Styrkepass klart · 3 set · 20 min · 2026-12-22')",[squad,a]);
   assert.equal((await due()).length,0);
   await as(b);await db.query('select public.schedule_rest_push(60)');await backdate(1);assert.equal((await due()).length,1);
  });
  await t.test('only the owner and the Edge Function touch the outbox',async()=>{
   await as(b);await assert.rejects(db.query('select * from public.push_outbox'),/permission/);await assert.rejects(db.query('select public.arc_push_rest_due()'),/permission/);
   await db.exec('reset role');await db.query('select public.arc_push_rest_due()');
   assert.ok((await db.query('select public.schema_status() s')).rows[0].s.installed.includes('041_rest_and_squad_push'));
  });
 }finally{await db.close();}
});
