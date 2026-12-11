-- Undoes 20261211180000_single_room.sql: rooms are made again, one open at a time. No data is removed.
-- Data as it was before the change is in the schema backup_20261211_single_room.
begin;
drop trigger if exists keep_main on public.rooms;
drop function if exists private.keep_main();
create function private.open_room() returns public.rooms
language sql stable security definer set search_path = '' as $$
  select * from public.rooms where open_at > now() - interval '90 seconds' order by open_at desc limit 1;
$$;
revoke all on function private.open_room() from public;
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
create or replace function public.join_room(room_code text) returns table (room public.rooms, player_number int)
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  r public.rooms;
  p public.players;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into r from public.rooms where code = upper(trim(room_code));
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
drop function if exists private.main_room();
drop index if exists public.rooms_one_main;
alter table public.rooms drop column if exists is_main;
delete from supabase_migrations.schema_migrations where name = 'single_room';
commit;
