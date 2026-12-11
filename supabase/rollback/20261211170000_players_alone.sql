-- Undoes 20261211170000_players_alone.sql. No data is touched. The website keeps working without it,
-- but players no longer see each other while the Stage is closed.
begin;
drop policy if exists "players hear each other" on realtime.messages;
drop policy if exists "players speak to each other" on realtime.messages;
drop function if exists public.people_here(uuid);
create or replace function private.topic_room(topic text) returns uuid
language sql immutable set search_path = '' as $$
  select case when topic ~ '^(stage|room|cursor):[0-9a-f-]{36}$' then split_part(topic, ':', 2)::uuid end;
$$;
delete from supabase_migrations.schema_migrations where name = 'players_alone';
commit;
