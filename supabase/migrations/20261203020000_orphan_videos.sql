-- The signed-in account's video files that no clip points at any more, for
-- the app's weekly cleanup. Files under a day old are left alone, since a
-- new clip's row can land after its video.
create function public.orphan_videos()
returns table (name text, bytes bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select o.name, coalesce((o.metadata->>'size')::bigint, 0)
  from storage.objects o
  where o.bucket_id = 'clips'
    and (storage.foldername(o.name))[1] = (select auth.uid())::text
    and o.created_at < now() - interval '1 day'
    and not exists (select 1 from public.clips c where c.video_path = o.name);
$$;

revoke execute on function public.orphan_videos() from anon, public;
grant execute on function public.orphan_videos() to authenticated;
