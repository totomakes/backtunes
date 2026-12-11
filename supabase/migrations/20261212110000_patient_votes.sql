-- Genre votes no longer wait forever. A genre vote needs half the room at first, and every 30 seconds it
-- waits the bar drops by one vote, down to 1: so a lone vote wins in the end unless someone takes it on.
-- With several genres waiting, the most votes win, then the oldest. After a change the next one waits
-- 90 seconds, so the song cannot flip back and forth. Clear all still needs half the room.

-- Every choice with live votes: how many, since when, how many it needs now, and when it will pass.
create or replace function private.vote_board(room uuid)
returns table (topic text, choice text, votes int, since timestamptz, need int, due timestamptz)
language sql stable security definer set search_path = '' as $$
  with here as (select private.people_in(room) n),
  live as (
    select v.topic, v.choice, count(*)::int votes, min(v.voted_at) since from public.votes v
    join public.players p on p.room_id = v.room_id and p.user_id = v.user_id
    where v.room_id = room and not p.banned and p.last_seen > now() - interval '100 seconds'
      and (v.topic = 'genre' or v.voted_at > now() - interval '2 minutes')
    group by 1, 2)
  select l.topic, l.choice, l.votes, l.since,
    case when l.topic = 'clear' then greatest(1, ceil(h.n / 2.0)::int)
         else greatest(1, ceil(h.n / 2.0)::int - floor(extract(epoch from now() - l.since) / 30)::int) end,
    case when l.topic = 'clear' then null
         else greatest(l.since + make_interval(secs => 30 * greatest(0, ceil(h.n / 2.0)::int - l.votes)),
                       r.song_at + interval '90 seconds') end
  from live l, here h, public.rooms r where r.id = room;
$$;

create or replace function private.settle(room uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.rooms;
  winner text;
  bar double precision;
begin
  if not exists (select 1 from private.vote_board(room) b where b.votes >= b.need) then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(room::text, 3));
  select * into r from public.rooms where id = room;

  if exists (select 1 from private.vote_board(room) b where b.topic = 'clear' and b.votes >= b.need) then
    delete from public.dots where room_id = room;
    delete from public.votes where room_id = room and topic = 'clear';
    update public.rooms set thinning = false, cleared_at = now() where id = room;
  end if;

  -- Ninety seconds between changes, which also lets the last one finish its glide.
  if now() < r.song_at + interval '90 seconds' then return; end if;
  select b.choice into winner from private.vote_board(room) b
  where b.topic = 'genre' and b.votes >= b.need and b.choice <> r.vibe order by b.votes desc, b.since limit 1;
  if winner is null then return; end if;
  -- On a bar line at least 4 seconds away, so every device knows in time and changes together.
  bar := ceil(private.song_now(r, now() + interval '4 seconds') / 16) * 16;
  update public.rooms set song_from = r.vibe, vibe = winner, song_tick = bar,
    song_at = now() + make_interval(secs => (bar - private.song_now(r, now())) * 15 / private.bpm(r.vibe))
  where id = room;
  delete from public.votes where room_id = room and topic = 'genre';
end $$;

revoke all on function private.vote_board(uuid) from public, anon, authenticated;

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
    -- Per genre: how many votes it needs right now, and when it will pass with the votes it has.
    'needs', (select coalesce(jsonb_object_agg(b.choice, b.need), '{}') from private.vote_board(room) b where b.topic = 'genre'),
    'due', (select coalesce(jsonb_object_agg(b.choice, extract(epoch from b.due) * 1000), '{}') from private.vote_board(room) b where b.topic = 'genre'),
    'key', key,
    -- The next few dots the tide will take, so screens can fade them out first.
    'fading', (select coalesce(jsonb_agg(f.id), '[]') from (select q.id from private.tide_queue(room, interval '15 seconds') q limit 5) f),
    'dots', case when key is distinct from seen then
      (select coalesce(jsonb_agg(jsonb_build_array(d.id, d.user_id = me, round(d.x::numeric, 4), round(d.y::numeric, 4), d.clip_id) order by d.seq), '[]')
       from public.dots d where d.room_id = room) end);
end $$;
