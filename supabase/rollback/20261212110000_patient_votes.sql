-- Undo 20261212110000_patient_votes.sql: half the room again, with no wait.

create or replace function private.settle(room uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.rooms;
  need int := ceil(private.people_in(room) / 2.0);
  winner text;
  bar double precision;
begin
  if need < 1 or not exists (select 1 from private.live_votes(room) v where v.votes >= need) then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(room::text, 3));
  select * into r from public.rooms where id = room;

  if exists (select 1 from private.live_votes(room) v where v.topic = 'clear' and v.votes >= need) then
    delete from public.dots where room_id = room;
    delete from public.votes where room_id = room and topic = 'clear';
    update public.rooms set thinning = false, cleared_at = now() where id = room;
  end if;

  -- One change at a time: the last one has to finish its glide.
  if now() < r.song_at + interval '4 seconds' then return; end if;
  select v.choice into winner from private.live_votes(room) v
  where v.topic = 'genre' and v.votes >= need and v.choice <> r.vibe order by v.votes desc limit 1;
  if winner is null then return; end if;
  -- On a bar line at least 4 seconds away, so every device knows in time and changes together.
  bar := ceil(private.song_now(r, now() + interval '4 seconds') / 16) * 16;
  update public.rooms set song_from = r.vibe, vibe = winner, song_tick = bar,
    song_at = now() + make_interval(secs => (bar - private.song_now(r, now())) * 15 / private.bpm(r.vibe))
  where id = room;
  delete from public.votes where room_id = room and topic = 'genre';
end $$;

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
  perform private.tide(room);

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
    -- The next few dots the tide will take, so screens can fade them out first.
    'fading', (select coalesce(jsonb_agg(f.id), '[]') from (select q.id from private.tide_queue(room, interval '15 seconds') q limit 5) f),
    'dots', case when key is distinct from seen then
      (select coalesce(jsonb_agg(jsonb_build_array(d.id, d.user_id = me, round(d.x::numeric, 4), round(d.y::numeric, 4), d.clip_id) order by d.seq), '[]')
       from public.dots d where d.room_id = room) end);
end $$;

drop function if exists private.vote_board(uuid);
