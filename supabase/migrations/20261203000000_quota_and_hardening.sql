-- Per-user storage quota, plus small fixes from the Supabase advisors.

/* ------------------------------------------------------------- quota */

-- Bytes of clip video each account may keep. Not writable by the account;
-- raise it for one person with an update as the database owner.
alter table public.profiles
  add column storage_quota_bytes bigint not null default 10737418240  -- 10 GiB
    check (storage_quota_bytes >= 0);

-- Bytes the account already stores. Security definer so the storage policy
-- below can ask without recursing into storage.objects policies.
create function private.stored_bytes(uid uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum((o.metadata->>'size')::bigint), 0)::bigint
  from storage.objects o
  where o.bucket_id = 'clips' and (storage.foldername(o.name))[1] = uid::text;
$$;

create function private.quota_bytes(uid uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.storage_quota_bytes from public.profiles p where p.user_id = uid),
                  10737418240);
$$;

-- New files are refused once the account is at or over its quota. A file
-- in progress isn't counted yet, so one upload can carry an account past it.
drop policy "own clip files: add" on storage.objects;
create policy "own clip files: add" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'clips'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and private.stored_bytes((select auth.uid())) < private.quota_bytes((select auth.uid()))
  );

-- The signed-in account's quota, for Settings and the pre-upload check.
create function public.storage_quota() returns bigint
language sql stable security invoker set search_path = '' as $$
  select private.quota_bytes((select auth.uid()));
$$;

revoke execute on function public.storage_quota() from anon, public;
grant execute on function public.storage_quota() to authenticated;
grant execute on function private.stored_bytes(uuid), private.quota_bytes(uuid) to authenticated;

/* ---------------------------------------------------------- advisors */

alter function public.share_clip(uuid) set search_path = '';
alter function public.share_day(date, uuid[]) set search_path = '';

create index if not exists error_reports_user on public.error_reports (user_id);
create index if not exists invites_used_by on public.invites (used_by);
create index if not exists profiles_invited_by on public.profiles (invited_by);
