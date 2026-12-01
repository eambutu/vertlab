-- Weight: the load used on a jump (e.g. a weighted squat jump), kept in the
-- unit it was entered in. Both columns are set together, or neither is
-- (bodyweight). The exercise picker defaults to the last weight used for the
-- same exercise, so index that lookup.

alter table public.clips
  add column weight numeric check (weight > 0 and weight <= 2000),
  add column weight_unit text check (weight_unit in ('lb', 'kg')),
  add constraint clips_weight_unit
    check ((weight is null) = (weight_unit is null));

create index clips_user_mode_weight on public.clips (user_id, mode, created_at desc)
  where weight is not null;
