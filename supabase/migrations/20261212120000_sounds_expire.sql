-- Recorded sounds die too: a voice note or sound file nobody has moved for 5 minutes goes, even when the room is
-- at 25 dots or fewer. Plain dots still stop at 25, so the music keeps playing.

create or replace function private.tide_queue(room uuid, ahead interval default interval '0') returns table (id uuid)
language sql stable security definer set search_path = '' as $$
  select q.id from (
    -- Above 25: plain dots after 2 minutes, recorded sounds after 5.
    (select d.id, d.moved_at, d.seq from public.dots d
     where d.room_id = room
       and d.moved_at + case when d.clip_id is null then interval '2 minutes' else interval '5 minutes' end < now() + ahead
     order by d.moved_at, d.seq
     limit greatest(0, (select count(*) from public.dots x where x.room_id = room) - private.tide_floor()))
    union
    -- A recorded sound goes after 5 minutes however few dots are left.
    (select d.id, d.moved_at, d.seq from public.dots d
     where d.room_id = room and d.clip_id is not null and d.moved_at + interval '5 minutes' < now() + ahead)
  ) q order by q.moved_at, q.seq;
$$;
