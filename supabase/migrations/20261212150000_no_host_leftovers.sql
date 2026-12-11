-- The room has had no hosts since 20261211190000_no_hosts, but their tables, functions and policies
-- stayed, answering "no" to every host check. This removes them. Each policy that mentioned hosts
-- is replaced by the same rule without them, so nothing a player can do changes.

-- A copy of the three tables first, so the undo script can put their rows back.
create schema if not exists backup_20261212_no_host_leftovers;
create table if not exists backup_20261212_no_host_leftovers.room_hosts as table public.room_hosts;
create table if not exists backup_20261212_no_host_leftovers.room_keys as table public.room_keys;
create table if not exists backup_20261212_no_host_leftovers.takes as table public.takes;
revoke all on schema backup_20261212_no_host_leftovers from public, anon, authenticated;

-- Policies: the same rules, minus hosts.
drop policy "room members read the room" on public.rooms;
create policy "room members read the room" on public.rooms for select to authenticated using (private.is_player(id));
drop policy "hosts change the room" on public.rooms;

drop policy "you see yourself, hosts see everyone" on public.players;
create policy "you see yourself" on public.players for select to authenticated using (user_id = (select auth.uid()));

drop policy "owners and hosts read clips" on public.clips;
create policy "owners read clips" on public.clips for select to authenticated using (user_id = (select auth.uid()));

drop policy "room members read dots" on public.dots;
create policy "room members read dots" on public.dots for select to authenticated using (private.is_player(room_id));
drop policy "hosts move any dot" on public.dots;
drop policy "remove your own dots, hosts remove any" on public.dots;
create policy "remove your own dots" on public.dots for delete to authenticated
  using (user_id = (select auth.uid()) and private.room_open(room_id));

-- The Stage's old channels (stage:, room:). Players talk on peers: under their own policies.
drop policy "members listen to their room" on realtime.messages;
drop policy "hosts speak to their room" on realtime.messages;

drop policy "owners and hosts hear clips" on storage.objects;
create policy "owners hear clips" on storage.objects for select to authenticated
  using (bucket_id = 'voice-clips' and (storage.foldername(name))[2] = (select auth.uid())::text);
drop policy "owners and hosts delete clips" on storage.objects;
create policy "owners delete clips" on storage.objects for delete to authenticated
  using (bucket_id = 'voice-clips' and (storage.foldername(name))[2] = (select auth.uid())::text);
drop policy "hosts manage takes" on storage.objects;

-- Functions only a host could call, and the check they all asked.
drop function public.create_room();
drop function public.close_room(uuid);
drop function public.claim_host(text, text);
drop function public.set_live(uuid, boolean);
drop function public.set_banned(uuid, uuid, boolean);
drop function public.clear_board(uuid);
drop function public.thin_dots(uuid);
drop function public.people_here(uuid);
drop table public.takes;
drop table public.room_keys;
drop table public.room_hosts;
drop function private.is_host(uuid);


-- The takes bucket was public. Nothing is saved there now, so it stops being readable by link.
do $$ begin
  if to_regclass('storage.buckets') is not null then update storage.buckets set public = false where id = 'takes'; end if;
end $$;
