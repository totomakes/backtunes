-- The tide: a busy room drifts back to a calm 25 dots by itself. Above 25, the dot left alone longest goes once
-- it is 2 minutes old (5 for a recorded sound), at most one every 3 seconds. Moving a dot starts its clock again.
-- Below 25 nothing goes, so a quiet room keeps playing. The full-room rule (150, thinning to 50) stays on top.

alter table public.dots add column moved_at timestamptz not null default now();
update public.dots set moved_at = created_at;
create index dots_room_moved on public.dots (room_id, moved_at);
alter table public.rooms add column tide_at timestamptz;

-- The clock is the database's: a phone cannot keep its own dot young by writing moved_at.
create or replace function private.stamp_moved() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then new.moved_at := now();
  elsif (new.x, new.y) is distinct from (old.x, old.y) then new.moved_at := now();
  else new.moved_at := old.moved_at;
  end if;
  return new;
end $$;
create trigger stamp_moved before insert or update on public.dots for each row execute function private.stamp_moved();

create or replace function private.tide_floor() returns int language sql immutable set search_path = '' as $$ select 25 $$;

-- The dots the tide may take within `ahead`, in the order it takes them, never more than the room has above 25.
create or replace function private.tide_queue(room uuid, ahead interval default interval '0') returns table (id uuid)
language sql stable security definer set search_path = '' as $$
  select d.id from public.dots d
  where d.room_id = room
    and d.moved_at + case when d.clip_id is null then interval '2 minutes' else interval '5 minutes' end < now() + ahead
  order by d.moved_at, d.seq
  limit greatest(0, (select count(*) from public.dots x where x.room_id = room) - private.tide_floor());
$$;

-- One dot at most, and only if the last one went 3 seconds ago. Whoever reads the room first does it.
create or replace function private.tide(room uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.rooms; gone uuid;
begin
  select * into r from public.rooms where id = room;
  if r.thinning or r.tide_at > now() - interval '3 seconds' then return; end if;
  if not pg_try_advisory_xact_lock(hashtextextended(room::text, 3)) then return; end if;
  delete from public.dots where id = (select q.id from private.tide_queue(room) q limit 1) returning id into gone;
  if gone is not null then update public.rooms set tide_at = now() where id = room; end if;
end $$;

revoke all on function private.stamp_moved(), private.tide_floor(), private.tide_queue(uuid, interval), private.tide(uuid) from public, anon, authenticated;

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
