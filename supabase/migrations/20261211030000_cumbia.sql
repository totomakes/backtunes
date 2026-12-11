alter table public.rooms drop constraint rooms_vibe_check;
alter table public.rooms add constraint rooms_vibe_check
  check (vibe in ('house','cumbia','synthwave','lofi','ambient'));
