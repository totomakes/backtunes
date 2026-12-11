-- Undoes 20261211190000_no_hosts.sql: the host and the Stage come back, votes go away. Dots and sounds stay.
-- The website from before that change (commit f0d9b31) has to be put back too.
-- Data as it was before the change is in the schema backup_20261211_no_hosts.
begin;
create or replace function private.is_host(room uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.room_hosts h
                 where h.room_id = room and h.user_id = (select auth.uid()));
$$;
grant execute on function public.create_room(), public.claim_host(text, text), public.set_live(uuid, boolean), public.close_room(uuid),
  public.clear_board(uuid), public.set_banned(uuid, uuid, boolean), public.thin_dots(uuid), public.people_here(uuid) to authenticated;
create trigger announce_dot after insert or delete on public.dots for each row execute function private.announce_dot();
create trigger announce_move after update of x, y on public.dots for each row execute function private.announce_dot();
create trigger announce_room after update on public.rooms for each row execute function private.announce_room();
create or replace function public.join_room(room_code text) returns table (room public.rooms, player_number int)
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  r public.rooms := private.main_room();
  p public.players;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if r.id is null then raise exception 'ROOM_NOT_FOUND'; end if;
  update public.players set last_seen = now() where room_id = r.id and user_id = me returning * into p;
  if p.user_id is null then
    perform pg_advisory_xact_lock(hashtextextended(r.id::text, 1));
    insert into public.players (room_id, user_id, number)
    select r.id, me, 1 + count(*) from public.players where room_id = r.id
    on conflict (room_id, user_id) do update set last_seen = now() returning * into p;
  end if;
  if p.banned then raise exception 'REMOVED_FROM_ROOM'; end if;
  return query select r, p.number;
end $$;
drop policy if exists "players read sounds in play" on public.clips;
drop policy if exists "players hear sounds in play" on storage.objects;
drop function if exists private.in_play(text);
drop index if exists public.clips_storage_path_idx;
alter table public.clips drop column if exists shared;
drop function if exists public.vote(uuid, text);
drop function if exists public.room_state(uuid, text, real, real);
drop function if exists private.settle(uuid);
drop function if exists private.live_votes(uuid);
drop function if exists private.people_in(uuid);
drop table if exists public.votes;
drop function if exists private.song_now(public.rooms, timestamptz);
drop function if exists private.bpm(text);
alter table public.players drop column if exists x, drop column if exists y, drop column if exists pointed_at;
alter table public.rooms drop column if exists song_from, drop column if exists song_at, drop column if exists song_tick,
  drop column if exists thinned_at, drop column if exists cleared_at;
delete from supabase_migrations.schema_migrations where name = 'no_hosts';
commit;
