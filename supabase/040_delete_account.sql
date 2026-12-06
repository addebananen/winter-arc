-- Delete my account (GDPR, the right to erasure). delete_my_account() removes everything stored about the
-- signed-in user: profile, journal and progress, squad membership, posts, reactions, friendships, push
-- subscriptions and the sign-in itself. Squads the user created are handed to the member who joined first,
-- or removed when nobody else is left; missions they created stay with the squad. Photo files are removed
-- by the app through the Storage API before this is called (Supabase does not allow deleting them in SQL).
-- Nothing is changed for anyone who does not call it.
begin;

create function public.delete_my_account() returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid=auth.uid(); s record; heir uuid;
begin
 if uid is null then raise exception 'Logga in först.'; end if;
 for s in select id from public.squads where created_by=uid loop
  select m.user_id into heir from public.squad_members m where m.squad_id=s.id and m.user_id<>uid order by m.joined_at, m.user_id limit 1;
  if heir is null then delete from public.squads where id=s.id;
  else update public.squads set created_by=heir where id=s.id; end if;
 end loop;
 update public.missions m set created_by=q.created_by from public.squads q where q.id=m.squad_id and m.created_by=uid;
 delete from auth.users where id=uid;
end;$$;

revoke all on function public.delete_my_account() from public,anon,authenticated;
grant execute on function public.delete_my_account() to authenticated;
insert into public.schema_migrations(name) values('040_delete_account') on conflict do nothing;
notify pgrst,'reload schema';
commit;
