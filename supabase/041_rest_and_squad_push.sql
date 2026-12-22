-- Two more push notifications, sent through the outbox and Edge Function from 037 (no Edge Function change):
-- 1) Rest timer: iPhone pauses a web app's timers when it is not on screen, so a rest timer that runs out
--    while the phone is locked would stay silent. When you leave the app during a rest, the app calls
--    schedule_rest_push(seconds) and the server sends "Vilan är slut" when the rest ends. Coming back
--    calls cancel_rest_push(). At most one waiting rest alert per person.
--    pg_cron checks every 5 seconds for alerts that are due and only then wakes the Edge Function.
-- 2) Squad workouts: when a squad mate finishes a workout (an automatic "… klart" post), the others get
--    "Maya har tränat 💪". At most one per squad mate and day. Switched with set_push_squad(on).
-- No existing data is changed.
begin;

alter table public.push_outbox add column send_after timestamptz not null default now();
alter table public.push_outbox add column category text not null default 'reaction' check (category in ('reaction','rest','squad'));
create index push_outbox_rest_due on public.push_outbox(send_after) where sent_at is null and category='rest';
alter table public.push_subscriptions add column squad boolean not null default true;

create function public.rest_push_ready() returns boolean language sql stable as $$ select true $$;
grant execute on function public.rest_push_ready() to authenticated;

create function public.set_push_squad(p_on boolean) returns void
language sql security definer set search_path=public,pg_temp as $$
 update public.push_subscriptions set squad=coalesce(p_on,true) where user_id=auth.uid();
$$;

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
   and case o.category when 'reaction' then s.reactions when 'squad' then s.squad else true end
  where o.id=any(ids) order by o.id;
end;$$;

-- Called by pg_cron every 5 seconds: wakes the Edge Function only when a rest alert is due.
create function public.arc_push_rest_due() returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if exists(select 1 from public.push_outbox where sent_at is null and category='rest' and send_after<=now()) then perform public.arc_push_kick(); end if;
end;$$;

revoke all on function public.set_push_squad(boolean),public.cancel_rest_push(),public.schedule_rest_push(integer),public.arc_squad_workout_push(),public.arc_push_rest_due() from public,anon,authenticated;
grant execute on function public.set_push_squad(boolean),public.cancel_rest_push(),public.schedule_rest_push(integer) to authenticated;
revoke all on function public.push_outbox_due() from public,anon,authenticated;
grant execute on function public.push_outbox_due() to service_role;

-- The 5-second check. Only on Supabase (pg_cron 1.5+ understands '5 seconds'); skipped in tests.
do $$ begin
 if to_regnamespace('cron') is not null then
  perform cron.unschedule(jobid) from cron.job where jobname='push-rest';
  perform cron.schedule('push-rest','5 seconds','select public.arc_push_rest_due()');
 end if;
end $$;

insert into public.schema_migrations(name) values('041_rest_and_squad_push') on conflict do nothing;
notify pgrst,'reload schema';
commit;
