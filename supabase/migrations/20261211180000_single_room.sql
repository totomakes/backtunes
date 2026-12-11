-- One room, for good. Every link and QR code ever shared leads to it, whatever code it carries.
-- Nobody can make a second one, and only its hosts can open the Stage. Older rooms keep their data
-- but nothing leads to them any more.
alter table public.rooms add column is_main boolean not null default false;
create unique index rooms_one_main on public.rooms (is_main) where is_main;
-- The room in use right now becomes the one.
update public.rooms set is_main = true
where id = (select id from public.rooms order by open_at desc nulls last, created_at desc limit 1);

create function private.main_room() returns public.rooms
language sql stable security definer set search_path = '' as $$
  select * from public.rooms where is_main;
$$;
revoke all on function private.main_room() from public;

-- Hosts may change the genre, but not which room is the one.
create function private.keep_main() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.is_main is distinct from old.is_main and current_user = 'authenticated' then
    raise exception 'Not allowed';
  end if;
  return new;
end $$;
create trigger keep_main before update on public.rooms for each row execute function private.keep_main();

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

-- Only ever makes a room on a fresh install. After that it gives hosts their room back.
create or replace function public.create_room() returns public.rooms
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  letters constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ';  -- no I, L, O
  r public.rooms;
begin
  if me is null then raise exception 'Sign in first'; end if;
  perform pg_advisory_xact_lock(hashtextextended('backtunes-open-room', 0));
  r := private.main_room();
  if r.id is not null then
    if private.is_host(r.id) then return r; end if;
    raise exception 'ROOM_EXISTS';
  end if;
  loop
    begin
      insert into public.rooms (code, open_at, is_main)
      select string_agg(substr(letters, 1 + floor(random() * length(letters))::int, 1), ''), now(), true
      from generate_series(1, 4) returning * into r;
      exit;
    exception when unique_violation then null;
    end;
  end loop;
  insert into public.room_hosts values (r.id, me);
  insert into public.room_keys (room_id) values (r.id);
  return r;
end $$;

-- The Stage's check-in. A Stage still open on an older room is told the spot is taken.
create or replace function public.set_live(room uuid, playing boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_host(room) then raise exception 'Hosts only'; end if;
  if room is distinct from (private.main_room()).id then raise exception 'ROOM_OPEN'; end if;
  update public.rooms set open_at = now(), live_at = case when playing then now() end where id = room;
end $$;

-- The home page always shows the room. Its music never stops, with or without a Stage.
create or replace function public.live_session() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when r.id is null then null else jsonb_build_object(
    'code', r.code, 'vibe', r.vibe, 'playing', true,
    'people', (select count(*) from public.players p
               where p.room_id = r.id and not p.banned and p.last_seen > now() - interval '100 seconds'),
    'dots', coalesce((select jsonb_agg(jsonb_build_array(d.id, round(d.x::numeric, 3), round(d.y::numeric, 3)))
      from (select * from public.dots where room_id = r.id order by seq desc limit 1000) d), '[]'::jsonb)) end
  from private.main_room() r;
$$;
drop function private.open_room();
