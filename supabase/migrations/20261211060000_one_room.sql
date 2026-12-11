-- One room at a time. A room is open while its Stage page is open: the Stage checks in every
-- 20 seconds, and a room that has been silent for 90 seconds (laptop closed) frees the spot.
alter table public.rooms add column open_at timestamptz;
create index on public.rooms (open_at) where open_at is not null;

create function private.open_room() returns public.rooms
language sql stable security definer set search_path = '' as $$
  select * from public.rooms where open_at > now() - interval '90 seconds' order by open_at desc limit 1;
$$;
revoke all on function private.open_room() from public;

-- The Stage's check-in. Refused while a different room is open.
create or replace function public.set_live(room uuid, playing boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_host(room) then raise exception 'Hosts only'; end if;
  perform pg_advisory_xact_lock(hashtextextended('backtunes-open-room', 0));
  if exists (select 1 from public.rooms r where r.id <> room and r.open_at > now() - interval '90 seconds') then
    raise exception 'ROOM_OPEN';
  end if;
  update public.rooms set open_at = now(), live_at = case when playing then now() end where id = room;
end $$;

create function public.close_room(room uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_host(room) then raise exception 'Hosts only'; end if;
  update public.rooms set open_at = null, live_at = null where id = room;
end $$;

create or replace function public.create_room() returns public.rooms
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  letters constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ';  -- no I, L, O
  r public.rooms;
begin
  if me is null then raise exception 'Sign in first'; end if;
  perform pg_advisory_xact_lock(hashtextextended('backtunes-open-room', 0));
  r := private.open_room();
  if r.id is not null then
    -- The host coming back gets their own room again.
    if private.is_host(r.id) then return r; end if;
    raise exception 'ROOM_OPEN';
  end if;
  if (select count(*) from public.room_hosts h join public.rooms x on x.id = h.room_id
      where h.user_id = me and x.created_at > now() - interval '1 hour') >= 10 then
    raise exception 'Too many rooms. Try again in an hour.';
  end if;
  loop
    begin
      insert into public.rooms (code, open_at)
      select string_agg(substr(letters, 1 + floor(random() * length(letters))::int, 1), ''), now()
      from generate_series(1, 4) returning * into r;
      exit;
    exception when unique_violation then null;
    end;
  end loop;
  insert into public.room_hosts values (r.id, me);
  insert into public.room_keys (room_id) values (r.id);
  return r;
end $$;

-- The home page now also shows a room whose music has not started yet.
create or replace function public.live_session() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when r.id is null then null else jsonb_build_object(
    'code', r.code, 'vibe', r.vibe, 'playing', coalesce(r.live_at > now() - interval '90 seconds', false),
    'people', (select count(*) from public.players p
               where p.room_id = r.id and not p.banned and p.last_seen > now() - interval '100 seconds'),
    'dots', coalesce((select jsonb_agg(jsonb_build_array(d.id, round(d.x::numeric, 3), round(d.y::numeric, 3)))
      from (select * from public.dots where room_id = r.id order by seq desc limit 1000) d), '[]'::jsonb)) end
  from private.open_room() r;
$$;

revoke all on function public.close_room(uuid) from public, anon;
grant execute on function public.close_room(uuid) to authenticated;
