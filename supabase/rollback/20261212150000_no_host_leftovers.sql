-- Puts the host leftovers back exactly as they were, rows included (from the backup schema).
create or replace function private.is_host(room uuid) returns boolean
language sql stable security definer set search_path = '' as $$ select false; $$;
grant execute on function private.is_host(uuid) to authenticated;

create table public.room_hosts (
  room_id uuid not null references public.rooms on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  primary key (room_id, user_id)
);
create index room_hosts_user_id_idx on public.room_hosts (user_id);
create table public.room_keys (
  room_id uuid primary key references public.rooms on delete cascade,
  host_key text not null default replace(gen_random_uuid()::text, '-', '')
);
create table public.takes (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms on delete cascade,
  storage_path text not null,
  kind text not null check (kind in ('full', 'loop')),
  seconds real not null,
  created_at timestamptz not null default now()
);
create index takes_room_id_idx on public.takes (room_id);
alter table public.room_hosts enable row level security;
alter table public.room_keys enable row level security;
alter table public.takes enable row level security;
revoke all on public.room_hosts, public.room_keys, public.takes from anon, authenticated;
grant select on public.room_hosts, public.room_keys to authenticated;
grant select, delete on public.takes to authenticated;
do $$ begin
  if to_regnamespace('backup_20261212_no_host_leftovers') is not null then
    insert into public.room_hosts select * from backup_20261212_no_host_leftovers.room_hosts on conflict do nothing;
    insert into public.room_keys select * from backup_20261212_no_host_leftovers.room_keys on conflict do nothing;
    insert into public.takes select * from backup_20261212_no_host_leftovers.takes on conflict do nothing;
  end if;
end $$;

create policy "you see your own host role" on public.room_hosts for select to authenticated using (user_id = (select auth.uid()));
create policy "hosts read the host key" on public.room_keys for select to authenticated using (private.is_host(room_id));
create policy "room members read takes" on public.takes for select to authenticated using (private.is_player(room_id) or private.is_host(room_id));
create policy "hosts save takes" on public.takes for insert to authenticated with check (private.is_host(room_id) and storage_path like room_id::text || '/%');
create policy "hosts delete takes" on public.takes for delete to authenticated using (private.is_host(room_id));

drop policy "room members read the room" on public.rooms;
create policy "room members read the room" on public.rooms for select to authenticated using (private.is_player(id) or private.is_host(id));
create policy "hosts change the room" on public.rooms for update to authenticated using (private.is_host(id)) with check (private.is_host(id));
drop policy "you see yourself" on public.players;
create policy "you see yourself, hosts see everyone" on public.players for select to authenticated using (user_id = (select auth.uid()) or private.is_host(room_id));
drop policy "owners read clips" on public.clips;
create policy "owners and hosts read clips" on public.clips for select to authenticated using (user_id = (select auth.uid()) or private.is_host(room_id));
drop policy "room members read dots" on public.dots;
create policy "room members read dots" on public.dots for select to authenticated using (private.is_player(room_id) or private.is_host(room_id));
create policy "hosts move any dot" on public.dots for update to authenticated using (private.is_host(room_id)) with check (private.is_host(room_id));
drop policy "remove your own dots" on public.dots;
create policy "remove your own dots, hosts remove any" on public.dots for delete to authenticated
  using ((user_id = (select auth.uid()) and private.room_open(room_id)) or private.is_host(room_id));
create policy "members listen to their room" on realtime.messages for select to authenticated
  using (extension = 'broadcast' and (
    private.is_host(private.topic_room((select realtime.topic())))
    or ((select realtime.topic()) like 'room:%' and private.is_player(private.topic_room((select realtime.topic()))))));
create policy "hosts speak to their room" on realtime.messages for insert to authenticated
  with check (extension = 'broadcast' and private.is_host(private.topic_room((select realtime.topic()))));
drop policy "owners hear clips" on storage.objects;
create policy "owners and hosts hear clips" on storage.objects for select to authenticated
  using (bucket_id = 'voice-clips' and ((storage.foldername(name))[2] = (select auth.uid())::text or private.is_host(((storage.foldername(name))[1])::uuid)));
drop policy "owners delete clips" on storage.objects;
create policy "owners and hosts delete clips" on storage.objects for delete to authenticated
  using (bucket_id = 'voice-clips' and ((storage.foldername(name))[2] = (select auth.uid())::text or private.is_host(((storage.foldername(name))[1])::uuid)));
create policy "hosts manage takes" on storage.objects for all to authenticated
  using (bucket_id = 'takes' and private.is_host(((storage.foldername(name))[1])::uuid))
  with check (bucket_id = 'takes' and private.is_host(((storage.foldername(name))[1])::uuid));
do $$ begin
  if to_regclass('storage.buckets') is not null then update storage.buckets set public = true where id = 'takes'; end if;
end $$;

-- The host-only actions, as they were (nobody but the service role could run them).
create or replace function public.claim_host(room_code text, key text) returns public.rooms
language plpgsql security definer set search_path = '' as $$
declare r public.rooms;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select x.* into r from public.rooms x join public.room_keys k on k.room_id = x.id
  where x.code = upper(trim(room_code)) and k.host_key = key;
  if r.id is null then raise exception 'BAD_HOST_LINK'; end if;
  insert into public.room_hosts values (r.id, auth.uid()) on conflict do nothing;
  return r;
end $$;
create or replace function public.clear_board(room uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_host(room) then raise exception 'Hosts only'; end if;
  perform set_config('backtunes.quiet', 'on', true);
  delete from public.dots where room_id = room;
  update public.rooms set thinning = false where id = room;
  perform realtime.send('{}'::jsonb, 'cleared', 'stage:' || room, true);
end $$;
create or replace function public.close_room(room uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_host(room) then raise exception 'Hosts only'; end if;
  update public.rooms set open_at = null, live_at = null where id = room;
end $$;
create or replace function public.create_room() returns public.rooms
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  letters constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ';
  r public.rooms;
begin
  if me is null then raise exception 'Sign in first'; end if;
  perform pg_advisory_xact_lock(hashtextextended('backtunes-open-room', 0));
  r := private.main_room();
  if r.id is not null then
    if private.is_host(r.id) then return r; end if;
    raise exception 'ROOM_EXISTS';
  end if;
  loop
    begin
      insert into public.rooms (code, open_at, is_main)
      select string_agg(substr(letters, 1 + floor(random() * length(letters))::int, 1), ''), now(), true
      from generate_series(1, 4) returning * into r;
      exit;
    exception when unique_violation then null;
    end;
  end loop;
  insert into public.room_hosts values (r.id, me);
  insert into public.room_keys (room_id) values (r.id);
  return r;
end $$;
create or replace function public.people_here(room uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.players p
  where p.room_id = room and not p.banned and p.last_seen > now() - interval '100 seconds'
  having private.is_player(room) or private.is_host(room);
$$;
create or replace function public.set_banned(room uuid, player uuid, ban boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_host(room) then raise exception 'Hosts only'; end if;
  update public.players set banned = ban where room_id = room and user_id = player;
  if ban then delete from public.dots where room_id = room and user_id = player; end if;
end $$;
create or replace function public.set_live(room uuid, playing boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_host(room) then raise exception 'Hosts only'; end if;
  if room is distinct from (private.main_room()).id then raise exception 'ROOM_OPEN'; end if;
  update public.rooms set open_at = now(), live_at = case when playing then now() end where id = room;
end $$;
create or replace function public.thin_dots(room uuid) returns jsonb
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
revoke all on function public.claim_host(text, text), public.clear_board(uuid), public.close_room(uuid), public.create_room(),
  public.people_here(uuid), public.set_banned(uuid, uuid, boolean), public.set_live(uuid, boolean), public.thin_dots(uuid)
  from public, anon, authenticated;
