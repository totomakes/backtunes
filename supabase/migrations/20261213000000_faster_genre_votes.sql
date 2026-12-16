-- Faster genre switching, with no cooldown between changes:
--   - A winning genre plays as soon as the change before it has landed (it starts on a bar line).
--   - Alone, it switches on the very next bar. In a crowd, on a bar at least 4 seconds ahead,
--     so every device hears in time and changes together.
--   - A genre vote needs one vote fewer every 12 seconds it waits.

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
         else greatest(1, ceil(h.n / 2.0)::int - floor(extract(epoch from now() - l.since) / 12)::int) end,
    case when l.topic = 'clear' then null
         when h.n <= 1 then greatest(now(), r.song_at)
         else greatest(l.since + make_interval(secs => 12 * greatest(0, ceil(h.n / 2.0)::int - l.votes)),
                       r.song_at) end
  from live l, here h, public.rooms r where r.id = room;
$$;

create or replace function private.settle(room uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.rooms;
  winner text;
  bar double precision;
  people int;
begin
  if not exists (select 1 from private.vote_board(room) b where b.votes >= b.need) then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(room::text, 3));
  select * into r from public.rooms where id = room;
  people := private.people_in(room);

  if exists (select 1 from private.vote_board(room) b where b.topic = 'clear' and b.votes >= b.need) then
    delete from public.dots where room_id = room;
    delete from public.votes where room_id = room and topic = 'clear';
    update public.rooms set thinning = false, cleared_at = now() where id = room;
  end if;

  -- No cooldown: only wait until the change before has landed, so two never overlap.
  if now() < r.song_at then return; end if;
  select b.choice into winner from private.vote_board(room) b
  where b.topic = 'genre' and b.votes >= b.need and b.choice <> r.vibe order by b.votes desc, b.since limit 1;
  if winner is null then return; end if;
  -- Solo switches on the very next bar; crowd schedules 4s ahead so all devices switch together.
  bar := ceil(private.song_now(r, now() + case when people <= 1 then interval '0.5 seconds' else interval '4 seconds' end) / 16) * 16;
  update public.rooms set song_from = r.vibe, vibe = winner, song_tick = bar,
    song_at = now() + make_interval(secs => (bar - private.song_now(r, now())) * 15 / private.bpm(r.vibe))
  where id = room;
  delete from public.votes where room_id = room and topic = 'genre';
end $$;

revoke all on function private.vote_board(uuid) from public, anon, authenticated;
revoke all on function private.settle(uuid) from public, anon, authenticated;
