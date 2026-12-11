-- Nobody is the host. Everyone in the room is a player, and the room decides by vote: when half of
-- the people here want another genre, or an empty canvas, it happens.

-- The song ---------------------------------------------------------------
-- Position is counted in 16ths. It passed `song_tick` at `song_at`, the moment the music changed (or
-- will change) from `song_from` to `vibe`. The tempo then glides for 4 seconds. src/audio/song.ts
-- does the same sum, so every device is at the same note.
alter table public.rooms
  add column song_from text,
  add column song_at timestamptz not null default now(),
  add column song_tick double precision not null default 0,
  add column thinned_at timestamptz,
  add column cleared_at timestamptz;

-- The same tempos as src/audio/vibes.ts.
create function private.bpm(vibe text) returns double precision
language sql immutable set search_path = '' as $$
  select case vibe when 'house' then 120 when 'cumbia' then 96 when 'synthwave' then 112 when 'lofi' then 92 else 84 end;
$$;

create function private.song_now(r public.rooms, at timestamptz) returns double precision
language plpgsql immutable set search_path = '' as $$
declare
  s double precision := extract(epoch from at - r.song_at);
  b1 double precision := private.bpm(r.vibe);
  b0 double precision := private.bpm(coalesce(r.song_from, r.vibe));
  k double precision := ln(b1 / b0);
begin
  if s <= 0 then return r.song_tick + s * b0 / 15; end if;
  if abs(k) < 1e-9 then return r.song_tick + s * b1 / 15; end if;
  return r.song_tick + b0 / 15 * 4 / k * (exp(k * least(s, 4) / 4) - 1) + greatest(0, s - 4) * b1 / 15;
end $$;

-- In a crowd, cursors travel with room_state instead of the live channel, which has a message limit.
alter table public.players add column x real, add column y real, add column pointed_at timestamptz;

-- Votes --------------------------------------------------------------------
create table public.votes (
  room_id uuid not null references public.rooms on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  topic text not null check (topic in ('genre', 'clear')),
  choice text not null,
  voted_at timestamptz not null default now(),
  primary key (room_id, user_id, topic)
);
create index on public.votes (user_id);
-- Only the functions below touch it.
alter table public.votes enable row level security;
revoke all on public.votes from anon, authenticated;

create function private.people_in(room uuid) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.players p
  where p.room_id = room and not p.banned and p.last_seen > now() - interval '100 seconds';
$$;

-- Votes that count: from people who are here. A vote to clear is about the canvas as it is now, so it
-- is forgotten after two minutes.
create function private.live_votes(room uuid) returns table (topic text, choice text, votes int)
language sql stable security definer set search_path = '' as $$
  select v.topic, v.choice, count(*)::int from public.votes v
  join public.players p on p.room_id = v.room_id and p.user_id = v.user_id
  where v.room_id = room and not p.banned and p.last_seen > now() - interval '100 seconds'
    and (v.topic = 'genre' or v.voted_at > now() - interval '2 minutes')
  group by 1, 2;
$$;

-- Acts on the votes. Also runs while people only look, because someone leaving can tip the balance.
create function private.settle(room uuid) returns void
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

-- Everything a player's screen needs, in one call every few seconds. It also says "I am still here",
-- counts the votes and thins out a full room. `seen` is the `key` of the dots this device already has,
-- and `x`, `y` this person's cursor if it moved.
create function public.room_state(room uuid, seen text default null, x real default null, y real default null) returns jsonb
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

-- `choice` is a genre or 'clear'. Voting for something twice takes the vote back.
create function public.vote(room uuid, choice text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  about text := case choice when 'clear' then 'clear' else 'genre' end;
begin
  if not private.is_player(room) then raise exception 'REMOVED_FROM_ROOM'; end if;
  if choice is null or choice not in ('clear', 'house', 'cumbia', 'synthwave', 'lofi', 'ambient') then raise exception 'Unknown choice'; end if;
  update public.players set last_seen = now() where room_id = room and user_id = me;
  delete from public.votes v where v.room_id = room and v.user_id = me and v.topic = about and v.choice = vote.choice
    and (about = 'genre' or v.voted_at > now() - interval '2 minutes');
  if not found and not exists (select 1 from public.rooms r where r.id = room and r.vibe = vote.choice) then
    insert into public.votes (room_id, user_id, topic, choice) values (room, me, about, choice)
    on conflict (room_id, user_id, topic) do update set choice = excluded.choice, voted_at = now();
  end if;
  return public.room_state(room);
end $$;

-- Joining makes the room if there is none yet, as on a fresh install.
create or replace function public.join_room(room_code text) returns table (room public.rooms, player_number int)
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  r public.rooms := private.main_room();
  p public.players;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if r.id is null then
    perform pg_advisory_xact_lock(hashtextextended('backtunes-open-room', 0));
    insert into public.rooms (code, is_main) values ('PLAY', true) on conflict do nothing;
    r := private.main_room();
  end if;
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

-- Sounds -------------------------------------------------------------------
-- Every device plays every sound now. Recordings made before this were promised to stay between their
-- owner and the host, so they are not shared. New ones can be fetched by the room while their dot is there.
alter table public.clips add column shared boolean not null default false;
alter table public.clips alter column shared set default true;

create function private.in_play(path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.clips c join public.dots d on d.clip_id = c.id
    where c.storage_path = path and c.shared and private.is_player(c.room_id));
$$;
create index on public.clips (storage_path);
create policy "players read sounds in play" on public.clips for select to authenticated
  using (private.in_play(storage_path));
create policy "players hear sounds in play" on storage.objects for select to authenticated
  using (bucket_id = 'voice-clips' and private.in_play(name));

-- No more hosts --------------------------------------------------------------
-- Every host right in every policy goes through this one function.
create or replace function private.is_host(room uuid) returns boolean
language sql stable security definer set search_path = '' as $$ select false; $$;
revoke execute on function public.create_room(), public.claim_host(text, text), public.set_live(uuid, boolean), public.close_room(uuid),
  public.clear_board(uuid), public.set_banned(uuid, uuid, boolean), public.thin_dots(uuid), public.people_here(uuid) from authenticated;
-- The live feed only the Stage listened to.
drop trigger announce_dot on public.dots;
drop trigger announce_move on public.dots;
drop trigger announce_room on public.rooms;

revoke all on function private.bpm(text), private.song_now(public.rooms, timestamptz), private.people_in(uuid),
  private.live_votes(uuid), private.settle(uuid), private.in_play(text) from public;
grant execute on function private.in_play(text) to authenticated;
revoke all on function public.room_state(uuid, text, real, real), public.vote(uuid, text) from public, anon;
grant execute on function public.room_state(uuid, text, real, real), public.vote(uuid, text) to authenticated;
