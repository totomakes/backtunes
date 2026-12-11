-- The room's 500 dots are shared by the people in it. Three people get 166 each, fifty get 10 each.
-- Before this, nobody could have more than 10, so a small room never got near 500.
create or replace function private.dot_share(room uuid) returns int
language sql stable security definer set search_path = '' as $$
  select greatest(1, floor(500.0 / greatest(1, count(*))))::int from public.players p
  where p.room_id = room and not p.banned and p.last_seen > now() - interval '100 seconds';
$$;
