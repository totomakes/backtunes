-- The host can tidy the canvas: move anyone's dot. Only the position can change, never the owner.
create policy "hosts move any dot" on public.dots for update to authenticated
  using (private.is_host(room_id)) with check (private.is_host(room_id));
