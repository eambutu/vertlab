-- Showcase: a separate set of clips to show off (your own best jumps) or to
-- keep as references (someone else's jump). A showcase clip is a full copy of
-- a library clip, with its own video file, so deleting the original from the
-- library never removes it.

alter table public.clips
  add column collection text not null default 'library'
    check (collection in ('library', 'showcase')),
  add column showcase_kind text
    check (showcase_kind in ('mine', 'reference')),
  -- Whose jump a reference is, e.g. an athlete's name. Optional.
  add column credit text check (char_length(credit) <= 80),
  -- The library clip this was copied from; cleared if that clip is deleted.
  add column source_clip_id uuid references public.clips (id) on delete set null,
  add constraint clips_showcase_kind
    check ((collection = 'showcase') = (showcase_kind is not null));

-- The library feed filters to one collection per user and day.
drop index if exists public.clips_user_day;
create index clips_user_day on public.clips (user_id, collection, day desc, created_at desc);
create index clips_source on public.clips (source_clip_id) where source_clip_id is not null;
