-- A room holds 500 dots. Everyone gets up to 10, fewer when more than 50 people are here.
-- A full room thins out: 50 dots stay, shared fairly, and the Stage removes the rest, oldest first,
-- over about 30 seconds. After that each new dot replaces the longest-living of those 50, until
-- all of them are gone and the room fills up again.
alter table public.rooms add column thinning boolean not null default false;
alter table public.dots add column kept boolean not null default false;
create index on public.dots (room_id, seq);

-- Rounded up, so a crowd of any size can fill the room. The total cap catches the difference.
create function private.dot_share(room uuid) returns int
language sql stable security definer set search_path = '' as $$
  select greatest(1, least(10, ceil(500.0 / greatest(1, count(*)))))::int from public.players p
  where p.room_id = room and not p.banned and p.last_seen > now() - interval '100 seconds';
$$;
revoke all on function private.dot_share(uuid) from public;

create or replace function private.cap_dots() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  thin boolean;
  gone int;
  total int;
begin
  -- One at a time per room, so fast tapping cannot slip past either cap.
  perform pg_advisory_xact_lock(hashtextextended(new.room_id::text, 2));
  select r.thinning into thin from public.rooms r where r.id = new.room_id;

  delete from public.dots where id in (
    select d.id from public.dots d
    where d.room_id = new.room_id and d.user_id = new.user_id
    order by d.seq desc offset private.dot_share(new.room_id));
  get diagnostics gone = row_count;

  if thin then
    -- A dot placed while the room thins out stays, and takes the place of the longest-living one.
    update public.dots set kept = true where id = new.id;
    delete from public.dots where id in (
      select d.id from public.dots d where d.room_id = new.room_id and d.kept order by d.seq desc offset 50);
  elsif gone = 0 then
    delete from public.dots where id = (
      select d.id from public.dots d where d.room_id = new.room_id and d.kept order by d.seq limit 1);
  end if;

  select count(*) into total from public.dots d where d.room_id = new.room_id;
  if not thin and total >= 500 then
    -- Everyone's newest dot first, then everyone's second newest, until there are 50.
    update public.dots set kept = id in (
      select s.id from (
        select d.id, d.seq, row_number() over (partition by d.user_id order by d.seq desc) as turn
        from public.dots d where d.room_id = new.room_id) s
      order by s.turn, s.seq desc limit 50)
    where room_id = new.room_id;
    update public.rooms set thinning = true where id = new.room_id;
  end if;
  if total > 500 then
    delete from public.dots where id in (
      select d.id from public.dots d where d.room_id = new.room_id and not d.kept order by d.seq limit total - 500);
  end if;
  return null;
end $$;

-- The Stage calls this once a second while its room thins out. Returns the ids it removed, so the
-- database does not have to send one message per dot.
create function public.thin_dots(room uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  ids jsonb;
  finished boolean;
begin
  if not private.is_host(room) then raise exception 'Hosts only'; end if;
  perform pg_advisory_xact_lock(hashtextextended(room::text, 2));
  if not exists (select 1 from public.rooms r where r.id = room and r.thinning) then
    return jsonb_build_object('gone', '[]'::jsonb, 'done', true);
  end if;
  perform set_config('backtunes.quiet', 'on', true);
  with removed as (
    delete from public.dots where id in (
      select d.id from public.dots d where d.room_id = room and not d.kept order by d.seq limit 15)
    returning id)
  select coalesce(jsonb_agg(id), '[]'::jsonb) into ids from removed;
  finished := not exists (select 1 from public.dots d where d.room_id = room and not d.kept);
  if finished then update public.rooms set thinning = false where id = room; end if;
  return jsonb_build_object('gone', ids, 'done', finished);
end $$;
revoke all on function public.thin_dots(uuid) from public, anon;
grant execute on function public.thin_dots(uuid) to authenticated;

create or replace function public.clear_board(room uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_host(room) then raise exception 'Hosts only'; end if;
  perform set_config('backtunes.quiet', 'on', true);
  delete from public.dots where room_id = room;
  update public.rooms set thinning = false where id = room;
  perform realtime.send('{}'::jsonb, 'cleared', 'stage:' || room, true);
end $$;
