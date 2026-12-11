-- The home page shows how many people have played so far.

create or replace function public.live_session() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when r.id is null then null else jsonb_build_object(
    'code', r.code, 'vibe', r.vibe, 'playing', true,
    'people', (select count(*) from public.players p
               where p.room_id = r.id and not p.banned and p.last_seen > now() - interval '100 seconds'),
    -- Everyone who has ever joined a room, once each: the "people have danced" on the home page.
    'played', (select count(distinct p.user_id) from public.players p),
    'dots', coalesce((select jsonb_agg(jsonb_build_array(d.id, round(d.x::numeric, 3), round(d.y::numeric, 3)))
      from (select * from public.dots where room_id = r.id order by seq desc limit 1000) d), '[]'::jsonb)) end
  from private.main_room() r;
$$;
