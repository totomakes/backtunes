-- Live cursors. Phones may speak on cursor:<room id> but only hosts hear it, so one movement is
-- one message. The Stage merges them and tells everyone through room:<room id>.
create or replace function private.topic_room(topic text) returns uuid
language sql immutable set search_path = '' as $$
  select case when topic ~ '^(stage|room|cursor):[0-9a-f-]{36}$' then split_part(topic, ':', 2)::uuid end;
$$;

create policy "players send their cursor" on realtime.messages for insert to authenticated
  with check (extension = 'broadcast' and (select realtime.topic()) like 'cursor:%'
    and private.is_player(private.topic_room((select realtime.topic()))));
