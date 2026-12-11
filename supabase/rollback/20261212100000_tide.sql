-- Undo 20261212100000_tide.sql.

create or replace function public.room_state(room uuid, seen text default null, x real default null, y real default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  r public.rooms;
  people int;
  key text;
begin
  if not private.is_player(room) then raise exception 'REMOVED_FROM_ROOM'; end if;
  update public.players set last_seen = now()
  where room_id = room and user_id = me and last_seen < now() - interval '15 seconds';
  if room_state.x between 0 and 1 and room_state.y between 0 and 1 then
    update public.players p set x = room_state.x, y = room_state.y, pointed_at = now() where p.room_id = room and p.user_id = me;
  end if;
  perform private.settle(room);

  if exists (select 1 from public.rooms x where x.id = room and x.thinning) and pg_try_advisory_xact_lock(hashtextextended(room::text, 2)) then
    select * into r from public.rooms where id = room;
    if r.thinning and (r.thinned_at is null or r.thinned_at < now() - interval '1 second') then
      delete from public.dots where id in (
        select d.id from public.dots d where d.room_id = room and not d.kept order by d.seq
        limit 15 * least(4, greatest(1, floor(extract(epoch from now() - coalesce(r.thinned_at, now()))))::int));
      update public.rooms set thinned_at = now(),
        thinning = exists (select 1 from public.dots d where d.room_id = room and not d.kept) where id = room;
    end if;
  end if;

  select * into r from public.rooms where id = room;
  people := private.people_in(room);
  select md5(coalesce(string_agg(d.id::text || d.x || ',' || d.y, '' order by d.seq), '')) into key from public.dots d where d.room_id = room;
  return jsonb_build_object(
    'people', people, 'limit', private.dot_share(room), 'need', greatest(1, ceil(people / 2.0)::int),
    'now', extract(epoch from clock_timestamp()) * 1000,
    'song', jsonb_build_object('from', coalesce(r.song_from, r.vibe), 'vibe', r.vibe, 'tick', r.song_tick,
      'at', extract(epoch from r.song_at) * 1000, 'seed', ('x' || left(r.id::text, 7))::bit(28)::int),
    'cleared', extract(epoch from r.cleared_at) * 1000,
    'votes', (select coalesce(jsonb_object_agg(case v.topic when 'clear' then 'clear' else v.choice end, v.votes), '{}') from private.live_votes(room) v),
    'mine', (select coalesce(jsonb_agg(case v.topic when 'clear' then 'clear' else v.choice end), '[]') from public.votes v
             where v.room_id = room and v.user_id = me and (v.topic = 'genre' or v.voted_at > now() - interval '2 minutes')),
    'cursors', (select coalesce(jsonb_agg(jsonb_build_array(p.number, round(p.x * 1000), round(p.y * 1000))), '[]')
                from public.players p where p.room_id = room and not p.banned and p.user_id <> me and p.pointed_at > now() - interval '15 seconds'),
    'key', key,
    'dots', case when key is distinct from seen then
      (select coalesce(jsonb_agg(jsonb_build_array(d.id, d.user_id = me, round(d.x::numeric, 4), round(d.y::numeric, 4), d.clip_id) order by d.seq), '[]')
       from public.dots d where d.room_id = room) end);
end $$;

drop function if exists private.tide(uuid);
drop function if exists private.tide_queue(uuid, interval);
drop function if exists private.tide_floor();
drop trigger if exists stamp_moved on public.dots;
drop function if exists private.stamp_moved();
drop index if exists public.dots_room_moved;
alter table public.dots drop column if exists moved_at;
alter table public.rooms drop column if exists tide_at;
