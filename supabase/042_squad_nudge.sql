-- "Peppa": a squad mate who has not trained today can be nudged from their profile. They get a push
-- "Maya peppar dig 👋" (through the outbox from 037/041, category 'squad', so the squad switch applies).
-- One nudge per sender, receiver and day. Returns true when the receiver has notifications on.
-- Needs 041. No existing data is changed.
begin;

create table public.squad_nudges(
 from_user uuid not null references auth.users(id) on delete cascade,
 to_user uuid not null references auth.users(id) on delete cascade,
 day date not null default current_date,
 created_at timestamptz not null default now(),
 primary key(from_user,to_user,day)
);
alter table public.squad_nudges enable row level security;
revoke all on public.squad_nudges from public,anon,authenticated;

create function public.nudge_member(p_user uuid) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_name text; v_on boolean;
begin
 if auth.uid() is null then raise exception 'Logga in först.'; end if;
 if p_user is null or p_user=auth.uid() then raise exception 'Välj någon annan i ditt squad.'; end if;
 if not exists(select 1 from public.squad_members a join public.squad_members b on a.squad_id=b.squad_id where a.user_id=auth.uid() and b.user_id=p_user) then
  raise exception 'Ni är inte i samma squad.'; end if;
 insert into public.squad_nudges(from_user,to_user) values(auth.uid(),p_user) on conflict do nothing;
 if not found then raise exception 'Du har redan peppat idag. Försök igen imorgon.'; end if;
 select left(coalesce(display_name,''),40) into v_name from public.profiles where id=auth.uid();
 v_name=coalesce(nullif(v_name,''),'Någon');
 v_on=exists(select 1 from public.push_subscriptions where user_id=p_user and squad);
 if v_on then
  insert into public.push_outbox(user_id,dedupe,tag,title_sv,body_sv,title_en,body_en,url,category)
  values(p_user,'nudge:'||auth.uid()||':'||p_user||':'||current_date,'nudge-'||auth.uid(),
   v_name||' peppar dig 👋','Dags för dagens pass? Squadet väntar på dig.',
   v_name||' is cheering you on 👋','Time for today''s workout? Your squad is waiting.','./#training','squad')
  on conflict(dedupe) do nothing;
  perform public.arc_push_kick();
 end if;
 return v_on;
end;$$;
revoke all on function public.nudge_member(uuid) from public,anon;
grant execute on function public.nudge_member(uuid) to authenticated;

insert into public.schema_migrations(name) values('042_squad_nudge') on conflict do nothing;
notify pgrst,'reload schema';
commit;
