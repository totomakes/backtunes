-- Undoes 20261211200000_shared_dots.sql: back to 10 dots each, fewer past 50 people.
begin;
create or replace function private.dot_share(room uuid) returns int
language sql stable security definer set search_path = '' as $$
  select greatest(1, least(10, ceil(500.0 / greatest(1, count(*)))))::int from public.players p
  where p.room_id = room and not p.banned and p.last_seen > now() - interval '100 seconds';
$$;
delete from supabase_migrations.schema_migrations where name = 'shared_dots';
commit;
