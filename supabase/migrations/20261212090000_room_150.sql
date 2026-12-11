-- A room holds 150 dots instead of 500. At 150 it thins down to the same 50 as before, so the music keeps
-- playing; past about 100 dots the canvas stopped being readable, and drawing fills a room fast.
-- The size lives in one function, so it can be tuned in one place.

create or replace function private.room_dots() returns int language sql immutable set search_path = '' as $$ select 150 $$;

create or replace function private.dot_share(room uuid) returns int
language sql stable security definer set search_path = '' as $$
  select greatest(1, floor(private.room_dots()::numeric / greatest(1, count(*))))::int from public.players p
  where p.room_id = room and not p.banned and p.last_seen > now() - interval '100 seconds';
$$;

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
  if not thin and total >= private.room_dots() then
    -- Everyone's newest dot first, then everyone's second newest, until there are 50.
    update public.dots set kept = id in (
      select s.id from (
        select d.id, d.seq, row_number() over (partition by d.user_id order by d.seq desc) as turn
        from public.dots d where d.room_id = new.room_id) s
      order by s.turn, s.seq desc limit 50)
    where room_id = new.room_id;
    update public.rooms set thinning = true where id = new.room_id;
  end if;
  if total > private.room_dots() then
    delete from public.dots where id in (
      select d.id from public.dots d where d.room_id = new.room_id and not d.kept order by d.seq limit total - private.room_dots());
  end if;
  return null;
end $$;

revoke all on function private.room_dots() from public, anon, authenticated;
