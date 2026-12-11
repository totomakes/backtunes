-- When no Stage is open, players keep each other company: they share cursors on peers:<room id>,
-- and can ask how many people are here. While a Stage is open nobody speaks there.
create or replace function private.topic_room(topic text) returns uuid
language sql immutable set search_path = '' as $$
  select case when topic ~ '^(stage|room|cursor|peers):[0-9a-f-]{36}$' then split_part(topic, ':', 2)::uuid end;
$$;

create policy "players hear each other" on realtime.messages for select to authenticated
  using (extension = 'broadcast' and (select realtime.topic()) like 'peers:%'
    and private.is_player(private.topic_room((select realtime.topic()))));
create policy "players speak to each other" on realtime.messages for insert to authenticated
  with check (extension = 'broadcast' and (select realtime.topic()) like 'peers:%'
    and private.is_player(private.topic_room((select realtime.topic()))));

-- Same window as the Stage's own count (HERE_MS). Null for anyone outside the room.
create function public.people_here(room uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.players p
  where p.room_id = room and not p.banned and p.last_seen > now() - interval '100 seconds'
  having private.is_player(room) or private.is_host(room);
$$;
revoke all on function public.people_here(uuid) from public, anon;
grant execute on function public.people_here(uuid) to authenticated;
