-- Sound files nobody can hear any more: the dot that played it is gone, it is over an hour old,
-- or the file has no record at all. Only the sweep-sounds Edge Function (service role) can ask.
create or replace function public.orphan_sounds() returns table (path text)
language sql stable security definer set search_path = '' as $$
  select o.name from storage.objects o
  where o.bucket_id = 'voice-clips' and o.created_at < now() - interval '1 hour'
    and not exists (
      select 1 from public.clips c join public.dots d on d.clip_id = c.id
      where c.storage_path = o.name)
  limit 500;
$$;
revoke all on function public.orphan_sounds() from public, anon, authenticated;
grant execute on function public.orphan_sounds() to service_role;

-- After the files are gone, their records go too.
create or replace function public.forget_sounds(paths text[]) returns integer
language sql security definer set search_path = '' as $$
  with gone as (
    delete from public.clips c where c.storage_path = any(paths)
      and not exists (select 1 from public.dots d where d.clip_id = c.id)
    returning 1)
  select count(*)::int from gone;
$$;
revoke all on function public.forget_sounds(text[]) from public, anon, authenticated;
grant execute on function public.forget_sounds(text[]) to service_role;
