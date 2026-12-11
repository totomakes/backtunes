-- The home page shows the session that is playing now. The Stage says "still playing" every
-- 20 seconds, and visitors read it through one function without signing in.
alter table public.rooms add column live_at timestamptz;
create index on public.rooms (live_at) where live_at is not null;

create function public.set_live(room uuid, playing boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_host(room) then raise exception 'Hosts only'; end if;
  update public.rooms set live_at = case when playing then now() end where id = room;
end $$;

-- The busiest live room: its code, genre, head-count and dot positions. No names, no user ids.
create function public.live_session() returns jsonb
language sql stable security definer set search_path = '' as $$
  with live as (
    select r.id, r.code, r.vibe, r.live_at,
      (select count(*) from public.players p
       where p.room_id = r.id and not p.banned and p.last_seen > now() - interval '100 seconds') as people
    from public.rooms r
    where r.live_at > now() - interval '50 seconds' and not r.locked
    order by people desc, r.live_at desc limit 1
  )
  select jsonb_build_object('code', l.code, 'vibe', l.vibe, 'people', l.people, 'dots', coalesce(
    (select jsonb_agg(jsonb_build_array(d.id, round(d.x::numeric, 3), round(d.y::numeric, 3)))
     from (select * from public.dots where room_id = l.id order by seq desc limit 1000) d), '[]'::jsonb))
  from live l;
$$;

revoke all on function public.set_live(uuid, boolean), public.live_session() from public, anon;
grant execute on function public.set_live(uuid, boolean) to authenticated;
grant execute on function public.live_session() to anon, authenticated;

-- "Still playing" is not a change the Stage needs to hear about.
drop trigger announce_room on public.rooms;
create trigger announce_room after update of vibe, locked on public.rooms
  for each row execute function private.announce_room();
