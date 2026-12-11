-- Undoes 20261211080000_full_room.sql: back to 10 dots each with no room limit. Keeps every dot.
-- Data as it was before the change is in the schema backup_20261211_dot_cap (rooms, players, dots, clips).
-- To also bring back dots removed since then, run the last block.
begin;
drop function if exists public.thin_dots(uuid);
create or replace function private.cap_dots() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- One at a time per person, so fast tapping cannot slip past the cap.
  perform pg_advisory_xact_lock(hashtextextended(new.room_id::text || new.user_id::text, 0));
  delete from public.dots where id in (
    select d.id from public.dots d
    where d.room_id = new.room_id and d.user_id = new.user_id
    order by d.seq desc offset 10);
  return null;
end $$;
create or replace function public.clear_board(room uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_host(room) then raise exception 'Hosts only'; end if;
  perform set_config('backtunes.quiet', 'on', true);
  delete from public.dots where room_id = room;
  perform realtime.send('{}'::jsonb, 'cleared', 'stage:' || room, true);
end $$;
drop function if exists private.dot_share(uuid);
drop index if exists public.dots_room_id_seq_idx;
alter table public.dots drop column if exists kept;
alter table public.rooms drop column if exists thinning;
delete from supabase_migrations.schema_migrations where name = 'full_room';
commit;

-- Optional, only to bring back removed dots:
-- alter table public.dots disable trigger user;
-- insert into public.dots (id, seq, room_id, user_id, clip_id, created_at, x, y) overriding system value
--   select id, seq, room_id, user_id, clip_id, created_at, x, y from backup_20261211_dot_cap.dots
--   on conflict (id) do nothing;
-- alter table public.dots enable trigger user;
