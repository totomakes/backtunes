-- People can drag their own dots. The Stage hears about it like any other change.
grant update (x, y) on public.dots to authenticated;
create policy "players move their own dots" on public.dots for update to authenticated
  using (user_id = (select auth.uid()) and private.is_player(room_id) and private.room_open(room_id))
  with check (user_id = (select auth.uid()));

create or replace function private.announce_dot() returns trigger
language plpgsql security definer set search_path = '' as $$
declare d public.dots := coalesce(new, old);
begin
  if current_setting('backtunes.quiet', true) = 'on' then return null; end if;
  perform realtime.send(
    case when tg_op = 'DELETE' then jsonb_build_object('id', d.id)
    else jsonb_build_object('id', d.id, 'userId', d.user_id, 'x', d.x, 'y', d.y, 'clipId', d.clip_id) end,
    case tg_op when 'DELETE' then 'dot-removed' when 'UPDATE' then 'dot-moved' else 'dot-added' end,
    'stage:' || d.room_id, true);
  return null;
end $$;
create trigger announce_move after update of x, y on public.dots
  for each row execute function private.announce_dot();
