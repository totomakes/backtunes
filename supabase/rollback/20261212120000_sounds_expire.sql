-- Undo 20261212120000_sounds_expire.sql: sounds stop at 25 like plain dots.

create or replace function private.tide_queue(room uuid, ahead interval default interval '0') returns table (id uuid)
language sql stable security definer set search_path = '' as $$
  select d.id from public.dots d
  where d.room_id = room
    and d.moved_at + case when d.clip_id is null then interval '2 minutes' else interval '5 minutes' end < now() + ahead
  order by d.moved_at, d.seq
  limit greatest(0, (select count(*) from public.dots x where x.room_id = room) - private.tide_floor());
$$;
