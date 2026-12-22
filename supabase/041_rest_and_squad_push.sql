-- Two more push notifications, sent through the outbox and Edge Function from 037 (no Edge Function change):
-- 1) Rest timer: iPhone pauses a web app's timers when it is not on screen, so a rest timer that runs out
--    while the phone is locked would stay silent. When you leave the app during a rest, the app calls
--    schedule_rest_push(seconds) and the server sends "Vilan är slut" when the rest ends. Coming back
--    calls cancel_rest_push(). At most one waiting rest alert per person.
--    pg_cron checks every 5 seconds for alerts that are due and only then wakes the Edge Function.
-- 2) Squad workouts: when a squad mate finishes a workout (an automatic "… klart" post), the others get
--    "Maya har tränat 💪". At most one per squad mate and day. Switched with set_push_squad(on).
-- 3) Weekly recap: Sunday at your reminder hour, "Din vecka: 4 pass · 5 perfekta dagar". Queued by an
--    hourly pg_cron job (arc_queue_weekly) that wakes the Edge Function. Switched with set_push_weekly(on).
-- 4) Habit reminders: a habit can carry "remind":"HH:MM" (and "remindText", its name in the language
--    it was set in). At that time, on a day the habit is due and not done yet, you get "Läs en bok".
--    Checked every minute by pg_cron (arc_queue_habit_reminders), once per habit and day.
-- No existing data is changed.
begin;

alter table public.push_outbox add column send_after timestamptz not null default now();
alter table public.push_outbox add column category text not null default 'reaction' check (category in ('reaction','rest','squad','weekly','habit'));
create index push_outbox_rest_due on public.push_outbox(send_after) where sent_at is null and category='rest';
alter table public.push_subscriptions add column squad boolean not null default true;
alter table public.push_subscriptions add column weekly boolean not null default true;

create function public.rest_push_ready() returns boolean language sql stable as $$ select true $$;
grant execute on function public.rest_push_ready() to authenticated;

create function public.set_push_squad(p_on boolean) returns void
language sql security definer set search_path=public,pg_temp as $$
 update public.push_subscriptions set squad=coalesce(p_on,true) where user_id=auth.uid();
$$;

create function public.set_push_weekly(p_on boolean) returns void
language sql security definer set search_path=public,pg_temp as $$
 update public.push_subscriptions set weekly=coalesce(p_on,true) where user_id=auth.uid();
$$;

-- Sunday recap, once per person and week, from the saved state (same rules as the app: finished strength
-- workouts and cardio sessions, and perfect habit days). p_now is only for tests.
create function public.arc_queue_weekly(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare r record; v_local timestamp; v_day date; v_from date; v_workouts integer; v_perfect integer; d date; hist jsonb; queued integer=0; v_sv text; v_en text;
begin
 for r in select distinct on (s.user_id) s.user_id, s.remind_hour, u.payload from public.push_subscriptions s join public.user_states u on u.user_id=s.user_id
   where s.weekly order by s.user_id, s.remind_hour loop
  v_local=p_now at time zone coalesce(r.payload->>'timezone','UTC');
  if extract(dow from v_local)<>0 or extract(hour from v_local)<r.remind_hour then continue; end if;
  v_day=v_local::date; v_from=v_day-6;
  select count(*) into v_workouts from (
   select s.value->>'date' d from jsonb_array_elements(coalesce(r.payload#>'{strength,sessions}','[]'::jsonb)) s where s.value->>'finishedAt' is not null
   union all select c.value->>'date' from jsonb_array_elements(coalesce(r.payload#>'{cardio,sessions}','[]'::jsonb)) c) w
   where w.d ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and w.d::date between v_from and v_day;
  hist=coalesce(r.payload->'history','{}'); v_perfect=0; d=v_from;
  while d<=v_day loop if public.arc_perfect(hist->d::text) then v_perfect=v_perfect+1; end if; d=d+1; end loop;
  if v_workouts=0 and v_perfect=0 then
   v_sv='En ny vecka börjar imorgon. Ett litet steg räcker för att komma igång.'; v_en='A new week starts tomorrow. One small step is enough to get going.';
  else
   v_sv=format('%s pass och %s %s. Ny vecka, nya steg imorgon.',v_workouts,v_perfect,case when v_perfect=1 then 'perfekt dag' else 'perfekta dagar' end);
   v_en=format('%s %s and %s %s. New week, new steps tomorrow.',v_workouts,case when v_workouts=1 then 'workout' else 'workouts' end,v_perfect,case when v_perfect=1 then 'perfect day' else 'perfect days' end);
  end if;
  insert into public.push_outbox(user_id,dedupe,tag,title_sv,body_sv,title_en,body_en,url,category)
  values(r.user_id,'week:'||r.user_id||':'||v_day,'weekly','Din vecka ✨',v_sv,'Your week ✨',v_en,'./#journey','weekly')
  on conflict(dedupe) do nothing;
  if found then queued=queued+1; end if;
 end loop;
 if queued>0 then perform public.arc_push_kick(); end if;
 return queued;
end;$$;

-- Habit reminders that are due now (or up to 10 minutes ago, if a run was missed). p_now is only for tests.
create function public.arc_queue_habit_reminders(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare r record; h jsonb; v_local timestamp; v_day text; v_now text; v_from text; v_dow integer; e jsonb; queued integer=0; v_name text;
begin
 for r in select distinct s.user_id, u.payload from public.push_subscriptions s join public.user_states u on u.user_id=s.user_id
   where jsonb_path_exists(u.payload,'$.habits[*].remind') loop
  v_local=p_now at time zone coalesce(r.payload->>'timezone','UTC');
  v_day=to_char(v_local,'YYYY-MM-DD'); v_now=to_char(v_local,'HH24:MI'); v_from=to_char(v_local-interval '10 minutes','HH24:MI'); v_dow=extract(dow from v_local);
  for h in select value from jsonb_array_elements(coalesce(r.payload->'habits','[]')) loop
   if coalesce(h->>'remind','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or coalesce((h->>'archived')::boolean,false) then continue; end if;
   if h->>'remind'>v_now or (v_from<v_now and h->>'remind'<=v_from) then continue; end if;
   if coalesce(h->>'start','')>v_day or (jsonb_typeof(h->'days')='array' and not (h->'days') @> to_jsonb(v_dow)) then continue; end if;
   e=r.payload#>array['history',v_day,'entries',h->>'id'];
   if e is not null and coalesce((e->>'value')::numeric,0)>=coalesce((e->>'target')::numeric,(h->>'target')::numeric) then continue; end if;
   v_name=left(coalesce(nullif(trim(h->>'remindText'),''),h->>'name'),70);
   insert into public.push_outbox(user_id,dedupe,tag,title_sv,body_sv,title_en,body_en,url,category)
   values(r.user_id,'habit:'||r.user_id||':'||(h->>'id')||':'||v_day,'habit-'||(h->>'id'),
    v_name,'Dags för dagens steg. Tryck för att bocka av.',v_name,'Time for today''s step. Tap to check it off.','./#today','habit')
   on conflict(dedupe) do nothing;
   if found then queued=queued+1; end if;
  end loop;
 end loop;
 if queued>0 then perform public.arc_push_kick(); end if;
 return queued;
end;$$;

create function public.cancel_rest_push() returns void
language sql security definer set search_path=public,pg_temp as $$
 delete from public.push_outbox where user_id=auth.uid() and category='rest' and sent_at is null;
$$;

create function public.schedule_rest_push(p_seconds integer) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if auth.uid() is null then raise exception 'Logga in först.'; end if;
 delete from public.push_outbox where user_id=auth.uid() and category='rest' and sent_at is null;
 if p_seconds is null or p_seconds<3 or p_seconds>900 then return; end if;
 if not exists(select 1 from public.push_subscriptions where user_id=auth.uid()) then return; end if;
 insert into public.push_outbox(user_id,dedupe,tag,title_sv,body_sv,title_en,body_en,url,category,send_after)
 values(auth.uid(),'rest:'||auth.uid()||':'||extract(epoch from clock_timestamp()),'rest',
  'Vilan är slut 💪','Dags för nästa set. Tryck för att fortsätta passet.',
  'Rest is over 💪','Time for your next set. Tap to get back to your workout.',
  './#training','rest',now()+make_interval(secs=>p_seconds))
 on conflict(dedupe) do nothing;
end;$$;

-- Squad mates are told when someone finishes a workout. Same posts as the feed's workout cards.
create function public.arc_squad_workout_push() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_name text; v_what text; v_en text; m record; queued boolean=false;
begin
 v_what=split_part(new.body,' · ',1);
 if v_what !~ '^.{1,60} klart$' then return new; end if;
 select left(coalesce(display_name,''),40) into v_name from public.profiles where id=new.user_id;
 v_name=coalesce(nullif(v_name,''),'Någon');
 v_en=case when v_what='Styrkepass klart' then 'a strength workout' when v_what='Löpning klart' then 'a run' else 'a workout' end;
 for m in select sm.user_id from public.squad_members sm where sm.squad_id=new.squad_id and sm.user_id<>new.user_id
   and exists(select 1 from public.push_subscriptions s where s.user_id=sm.user_id and s.squad) loop
  insert into public.push_outbox(user_id,dedupe,tag,title_sv,body_sv,title_en,body_en,url,category)
  values(m.user_id,'squad:'||new.user_id||':'||m.user_id||':'||current_date,'squad-'||new.user_id,
   v_name||' har tränat 💪',v_what||'. Skicka en reaktion och peppa vidare.',
   v_name||' just trained 💪','Finished '||v_en||'. Send a cheer in the squad.','./#squad/feed','squad')
  on conflict(dedupe) do nothing;
  queued=queued or found;
 end loop;
 if queued then perform public.arc_push_kick(); end if;
 return new;
exception when others then return new; -- a notification must never block a post
end;$$;
create trigger arc_squad_workout_push after insert on public.posts for each row execute function public.arc_squad_workout_push();

-- Same as 037, plus: alerts wait for send_after, rest alerts that are more than two minutes late are
-- dropped (you are back in the app by then), and the reactions switch only applies to reactions.
create or replace function public.push_outbox_due() returns table(endpoint text,p256dh text,auth text,kind text,title text,body text,url text)
language plpgsql volatile security definer set search_path=public,pg_temp as $$
declare ids bigint[];
begin
 update public.push_outbox set sent_at=now() where sent_at is null and category='rest' and send_after<now()-interval '2 minutes';
 delete from public.push_outbox where category='rest' and sent_at<now()-interval '1 day';
 select array_agg(o.id) into ids from public.push_outbox o where o.sent_at is null and o.send_after<=now() and o.created_at>now()-interval '1 day';
 if ids is null then return; end if;
 update public.push_outbox set sent_at=now() where id=any(ids);
 return query select s.endpoint,s.p256dh,s.auth,o.tag,
  case when s.lang='sv' then o.title_sv else o.title_en end,
  case when s.lang='sv' then o.body_sv else o.body_en end,o.url
  from public.push_outbox o join public.push_subscriptions s on s.user_id=o.user_id
   and case o.category when 'reaction' then s.reactions when 'squad' then s.squad when 'weekly' then s.weekly else true end
  where o.id=any(ids) order by o.id;
end;$$;

-- Called by pg_cron every 5 seconds: wakes the Edge Function only when a rest alert is due.
create function public.arc_push_rest_due() returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if exists(select 1 from public.push_outbox where sent_at is null and category='rest' and send_after<=now()) then perform public.arc_push_kick(); end if;
end;$$;

revoke all on function public.arc_queue_habit_reminders(timestamptz),public.set_push_weekly(boolean),public.arc_queue_weekly(timestamptz),public.set_push_squad(boolean),public.cancel_rest_push(),public.schedule_rest_push(integer),public.arc_squad_workout_push(),public.arc_push_rest_due() from public,anon,authenticated;
grant execute on function public.set_push_weekly(boolean),public.set_push_squad(boolean),public.cancel_rest_push(),public.schedule_rest_push(integer) to authenticated;
revoke all on function public.push_outbox_due() from public,anon,authenticated;
grant execute on function public.push_outbox_due() to service_role;

-- The 5-second check. Only on Supabase (pg_cron 1.5+ understands '5 seconds'); skipped in tests.
do $$ begin
 if to_regnamespace('cron') is not null then
  perform cron.unschedule(jobid) from cron.job where jobname='push-rest';
  perform cron.schedule('push-rest','5 seconds','select public.arc_push_rest_due()');
  perform cron.unschedule(jobid) from cron.job where jobname='push-weekly';
  perform cron.schedule('push-weekly','2 * * * *','select public.arc_queue_weekly()');
  perform cron.unschedule(jobid) from cron.job where jobname='push-habits';
  perform cron.schedule('push-habits','* * * * *','select public.arc_queue_habit_reminders()');
 end if;
end $$;

insert into public.schema_migrations(name) values('041_rest_and_squad_push') on conflict do nothing;
notify pgrst,'reload schema';
commit;
