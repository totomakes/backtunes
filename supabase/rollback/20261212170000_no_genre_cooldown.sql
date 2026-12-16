-- Rollback: back to a 90 second wait between genre changes and votes that need one fewer every 30 seconds.
-- These are the exact definitions that were live on 2026-12-16, read from the database before the change.

CREATE OR REPLACE FUNCTION private.vote_board(room uuid)
 RETURNS TABLE(topic text, choice text, votes integer, since timestamp with time zone, need integer, due timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION private.settle(room uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

  if now() < r.song_at + interval '90 seconds' then return; end if;
  select b.choice into winner from private.vote_board(room) b
  where b.topic = 'genre' and b.votes >= b.need and b.choice <> r.vibe order by b.votes desc, b.since limit 1;
  if winner is null then return; end if;
  bar := ceil(private.song_now(r, now() + interval '4 seconds') / 16) * 16;
  update public.rooms set song_from = r.vibe, vibe = winner, song_tick = bar,
    song_at = now() + make_interval(secs => (bar - private.song_now(r, now())) * 15 / private.bpm(r.vibe))
  where id = room;
  delete from public.votes where room_id = room and topic = 'genre';
end $function$;

revoke all on function private.vote_board(uuid) from public, anon, authenticated;
revoke all on function private.settle(uuid) from public, anon, authenticated;
