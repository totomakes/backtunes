-- The board is an open field, not a grid. A dot is a free position; the Stage works out
-- timing and pitch from it.
alter table public.dots add column x real, add column y real;
update public.dots set x = random(), y = random();
alter table public.dots
  alter column x set not null, alter column y set not null,
  add check (x between 0 and 1), add check (y between 0 and 1),
  drop column step, drop column "row";   -- also drops the one-dot-per-cell rule
grant insert (x, y) on public.dots to authenticated;

create or replace function private.announce_dot() returns trigger
language plpgsql security definer set search_path = '' as $$
declare d public.dots := coalesce(new, old);
begin
  if current_setting('backtunes.quiet', true) = 'on' then return null; end if;
  perform realtime.send(
    case when tg_op = 'DELETE' then jsonb_build_object('id', d.id)
    else jsonb_build_object('id', d.id, 'userId', d.user_id, 'x', d.x, 'y', d.y, 'clipId', d.clip_id) end,
    case when tg_op = 'DELETE' then 'dot-removed' else 'dot-added' end,
    'stage:' || d.room_id, true);
  return null;
end $$;

-- The host only picks a genre. Tempo, layers and rhythm belong to the app's conductor now.
alter table public.rooms
  drop column bpm, drop column bars, drop column double_time,
  drop column fill_enabled, drop column muted_lanes;
