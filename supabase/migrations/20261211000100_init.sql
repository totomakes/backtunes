-- BackTunes schema.
--
-- Traffic design: 70 phones each hearing every tap would be 70 messages per tap. Instead,
-- a trigger sends each dot only to the Stage (topic stage:<room id>). The Stage then sends
-- phones one merged snapshot on a timer (topic room:<room id>).

create schema if not exists private;
grant usage on schema private to authenticated;

-- Tables -----------------------------------------------------------------

create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  vibe text not null default 'house' check (vibe in ('house','synthwave','lofi','ambient')),
  bpm int check (bpm between 60 and 160),            -- null = the vibe's own tempo
  bars int not null default 1 check (bars in (1, 2)), -- 16 or 32 steps
  double_time boolean not null default false,
  locked boolean not null default false,
  voice_enabled boolean not null default true,
  fill_enabled boolean not null default true,
  muted_lanes text[] not null default '{}' check (muted_lanes <@ array['bass','pad','lead','sparkle']),
  created_at timestamptz not null default now()
);

create table public.room_hosts (
  room_id uuid not null references public.rooms on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  primary key (room_id, user_id)
);

-- The secret in the host link. Lets a second device become host.
create table public.room_keys (
  room_id uuid primary key references public.rooms on delete cascade,
  host_key text not null default replace(gen_random_uuid()::text, '-', '')
);

create table public.players (
  room_id uuid not null references public.rooms on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  number int not null,                               -- join order, also picks the colour
  last_seen timestamptz not null default now(),
  banned boolean not null default false,
  primary key (room_id, user_id)
);

create table public.clips (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  storage_path text not null,
  hz real not null default 0 check (hz between 0 and 2000),
  melodic boolean not null,
  created_at timestamptz not null default now()
);

create table public.dots (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,           -- placement order for "oldest goes first"
  room_id uuid not null references public.rooms on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  step int not null check (step between 0 and 31),
  "row" int not null check ("row" between 0 and 11),
  clip_id uuid references public.clips on delete cascade,
  created_at timestamptz not null default now(),
  unique (room_id, user_id, step, "row")
);

create table public.takes (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms on delete cascade,
  storage_path text not null,
  kind text not null check (kind in ('full', 'loop')),
  seconds real not null,
  created_at timestamptz not null default now()
);

create index on public.room_hosts (user_id);
create index on public.players (user_id);
create index on public.clips (room_id);
create index on public.clips (user_id);
create index on public.dots (user_id);
create index on public.dots (clip_id);
create index on public.takes (room_id);

-- Who is who -------------------------------------------------------------

create function private.is_host(room uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.room_hosts h
                 where h.room_id = room and h.user_id = (select auth.uid()));
$$;

create function private.is_player(room uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.players p
                 where p.room_id = room and p.user_id = (select auth.uid()) and not p.banned);
$$;

create function private.room_open(room uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.rooms r where r.id = room and not r.locked);
$$;

create function private.voice_open(room uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.rooms r where r.id = room and not r.locked and r.voice_enabled);
$$;

-- "stage:<uuid>" or "room:<uuid>" -> uuid, null for anything else.
create function private.topic_room(topic text) returns uuid
language sql immutable set search_path = '' as $$
  select case when topic ~ '^(stage|room):[0-9a-f-]{36}$' then split_part(topic, ':', 2)::uuid end;
$$;

revoke all on all functions in schema private from public;
grant execute on all functions in schema private to authenticated;

-- Row level security -----------------------------------------------------

alter table public.rooms enable row level security;
alter table public.room_hosts enable row level security;
alter table public.room_keys enable row level security;
alter table public.players enable row level security;
alter table public.clips enable row level security;
alter table public.dots enable row level security;
alter table public.takes enable row level security;

revoke all on all tables in schema public from anon, authenticated;
grant select on public.rooms, public.room_hosts, public.room_keys, public.players,
                public.clips, public.dots, public.takes to authenticated;
grant update (vibe, bpm, bars, double_time, locked, voice_enabled, fill_enabled, muted_lanes)
  on public.rooms to authenticated;
grant insert (id, room_id, storage_path, hz, melodic) on public.clips to authenticated;
grant insert (id, room_id, step, "row", clip_id) on public.dots to authenticated;
grant insert (room_id, storage_path, kind, seconds) on public.takes to authenticated;
grant delete on public.dots, public.takes to authenticated;

create policy "room members read the room" on public.rooms for select to authenticated
  using (private.is_player(id) or private.is_host(id));
create policy "hosts change the room" on public.rooms for update to authenticated
  using (private.is_host(id)) with check (private.is_host(id));

create policy "you see your own host role" on public.room_hosts for select to authenticated
  using (user_id = (select auth.uid()));
create policy "hosts read the host key" on public.room_keys for select to authenticated
  using (private.is_host(room_id));

create policy "you see yourself, hosts see everyone" on public.players for select to authenticated
  using (user_id = (select auth.uid()) or private.is_host(room_id));

create policy "owners and hosts read clips" on public.clips for select to authenticated
  using (user_id = (select auth.uid()) or private.is_host(room_id));
create policy "players add their own clips" on public.clips for insert to authenticated
  with check (user_id = (select auth.uid()) and private.is_player(room_id) and private.voice_open(room_id)
              and storage_path like room_id::text || '/' || (select auth.uid())::text || '/%');

create policy "room members read dots" on public.dots for select to authenticated
  using (private.is_player(room_id) or private.is_host(room_id));
create policy "players place their own dots" on public.dots for insert to authenticated
  with check (user_id = (select auth.uid()) and private.is_player(room_id) and private.room_open(room_id)
              and (clip_id is null or exists (
                select 1 from public.clips c
                where c.id = clip_id and c.user_id = (select auth.uid()) and c.room_id = dots.room_id)));
create policy "remove your own dots, hosts remove any" on public.dots for delete to authenticated
  using ((user_id = (select auth.uid()) and private.room_open(room_id)) or private.is_host(room_id));

create policy "room members read takes" on public.takes for select to authenticated
  using (private.is_player(room_id) or private.is_host(room_id));
create policy "hosts save takes" on public.takes for insert to authenticated
  with check (private.is_host(room_id) and storage_path like room_id::text || '/%');
create policy "hosts delete takes" on public.takes for delete to authenticated
  using (private.is_host(room_id));

-- The 10-dot cap ---------------------------------------------------------

create function private.cap_dots() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- One at a time per person, so fast tapping cannot slip past the cap.
  perform pg_advisory_xact_lock(hashtextextended(new.room_id::text || new.user_id::text, 0));
  delete from public.dots where id in (
    select d.id from public.dots d
    where d.room_id = new.room_id and d.user_id = new.user_id
    order by d.seq desc offset 10);
  return null;
end $$;
create trigger cap_dots after insert on public.dots
  for each row execute function private.cap_dots();

-- Live feed to the Stage -------------------------------------------------

create function private.announce_dot() returns trigger
language plpgsql security definer set search_path = '' as $$
declare d public.dots := coalesce(new, old);
begin
  if current_setting('backtunes.quiet', true) = 'on' then return null; end if;
  perform realtime.send(
    case when tg_op = 'DELETE' then jsonb_build_object('id', d.id)
    else jsonb_build_object('id', d.id, 'userId', d.user_id, 'step', d.step, 'row', d."row", 'clipId', d.clip_id) end,
    case when tg_op = 'DELETE' then 'dot-removed' else 'dot-added' end,
    'stage:' || d.room_id, true);
  return null;
end $$;
create trigger announce_dot after insert or delete on public.dots
  for each row execute function private.announce_dot();

create function private.announce_room() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(to_jsonb(new), 'room', 'stage:' || new.id, true);
  return null;
end $$;
create trigger announce_room after update on public.rooms
  for each row execute function private.announce_room();

create policy "members listen to their room" on realtime.messages for select to authenticated
  using (extension = 'broadcast' and (
    private.is_host(private.topic_room((select realtime.topic())))
    or ((select realtime.topic()) like 'room:%' and private.is_player(private.topic_room((select realtime.topic()))))));
create policy "hosts speak to their room" on realtime.messages for insert to authenticated
  with check (extension = 'broadcast' and private.is_host(private.topic_room((select realtime.topic()))));

-- Actions ----------------------------------------------------------------

create function public.create_room() returns public.rooms
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  letters constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ';  -- no I, L, O
  r public.rooms;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if (select count(*) from public.room_hosts h join public.rooms x on x.id = h.room_id
      where h.user_id = me and x.created_at > now() - interval '1 hour') >= 10 then
    raise exception 'Too many rooms. Try again in an hour.';
  end if;
  loop
    begin
      insert into public.rooms (code)
      select string_agg(substr(letters, 1 + floor(random() * length(letters))::int, 1), '')
      from generate_series(1, 4) returning * into r;
      exit;
    exception when unique_violation then null;
    end;
  end loop;
  insert into public.room_hosts values (r.id, me);
  insert into public.room_keys (room_id) values (r.id);
  return r;
end $$;

-- Joining also works as the heartbeat: it refreshes last_seen and returns the current room.
create function public.join_room(room_code text) returns table (room public.rooms, player_number int)
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  r public.rooms;
  p public.players;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into r from public.rooms where code = upper(trim(room_code));
  if r.id is null then raise exception 'ROOM_NOT_FOUND'; end if;
  update public.players set last_seen = now() where room_id = r.id and user_id = me returning * into p;
  if p.user_id is null then
    perform pg_advisory_xact_lock(hashtextextended(r.id::text, 1));
    insert into public.players (room_id, user_id, number)
    select r.id, me, 1 + count(*) from public.players where room_id = r.id
    on conflict (room_id, user_id) do update set last_seen = now() returning * into p;
  end if;
  if p.banned then raise exception 'REMOVED_FROM_ROOM'; end if;
  return query select r, p.number;
end $$;

create function public.claim_host(room_code text, key text) returns public.rooms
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

-- One message for the whole board instead of one per dot.
create function public.clear_board(room uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_host(room) then raise exception 'Hosts only'; end if;
  perform set_config('backtunes.quiet', 'on', true);
  delete from public.dots where room_id = room;
  perform realtime.send('{}'::jsonb, 'cleared', 'stage:' || room, true);
end $$;

create function public.set_banned(room uuid, player uuid, ban boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_host(room) then raise exception 'Hosts only'; end if;
  update public.players set banned = ban where room_id = room and user_id = player;
  if ban then delete from public.dots where room_id = room and user_id = player; end if;
end $$;

revoke all on all functions in schema public from public, anon;
grant execute on function public.create_room(), public.join_room(text), public.claim_host(text, text),
  public.clear_board(uuid), public.set_banned(uuid, uuid, boolean) to authenticated;

-- Files ------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('voice-clips', 'voice-clips', false, 200000, array['audio/wav']),
  ('takes', 'takes', true, 50000000, array['audio/wav']);

-- Voice clips live at <room>/<user>/<clip>.wav and are private to the owner and the hosts.
create policy "players upload their own clips" on storage.objects for insert to authenticated
  with check (bucket_id = 'voice-clips' and (storage.foldername(name))[2] = (select auth.uid())::text
    and private.is_player(((storage.foldername(name))[1])::uuid)
    and private.voice_open(((storage.foldername(name))[1])::uuid));
create policy "owners and hosts hear clips" on storage.objects for select to authenticated
  using (bucket_id = 'voice-clips' and ((storage.foldername(name))[2] = (select auth.uid())::text
    or private.is_host(((storage.foldername(name))[1])::uuid)));
create policy "owners and hosts delete clips" on storage.objects for delete to authenticated
  using (bucket_id = 'voice-clips' and ((storage.foldername(name))[2] = (select auth.uid())::text
    or private.is_host(((storage.foldername(name))[1])::uuid)));
-- Takes live at <room>/<file>.wav. The bucket is public so a link can be shared.
create policy "hosts manage takes" on storage.objects for all to authenticated
  using (bucket_id = 'takes' and private.is_host(((storage.foldername(name))[1])::uuid))
  with check (bucket_id = 'takes' and private.is_host(((storage.foldername(name))[1])::uuid));
