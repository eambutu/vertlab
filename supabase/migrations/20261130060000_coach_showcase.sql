-- Team showcase and coach accounts.
--
-- Every account gets a profile with a display name and a role (athlete or
-- coach). Members of the team see each other's showcase clips, read-only.
-- Membership comes only from an invite link a member made (or, for accounts
-- that existed before this migration, from the backfill below), so an open
-- sign-up never sees anyone else's clips. Libraries stay owner-only.

/* ------------------------------------------------------------- profiles */

create table public.profiles (
  user_id       uuid primary key references auth.users on delete cascade,
  display_name  text not null default '' check (char_length(display_name) <= 60),
  role          text not null default 'athlete' check (role in ('athlete', 'coach')),
  member        boolean not null default false,  -- sees and shows in the team showcase
  invited_by    uuid references auth.users on delete set null,
  created_at    timestamptz not null default now()
);

-- Accounts that already exist are the team: they become athlete members.
insert into public.profiles (user_id, member)
select id, true from auth.users
on conflict (user_id) do nothing;

/* -------------------------------------------------------------- invites */

create table public.invites (
  id          uuid primary key default gen_random_uuid(),
  token       text not null unique,
  created_by  uuid not null default auth.uid() references auth.users on delete cascade,
  role        text not null default 'coach' check (role in ('athlete', 'coach')),
  created_at  timestamptz not null default now(),
  used_by     uuid references auth.users on delete set null,
  used_at     timestamptz,
  revoked_at  timestamptz
);

create index invites_created_by on public.invites (created_by, created_at desc);

create trigger invites_token before insert on public.invites
  for each row execute function private.set_share_token();

/* ------------------------------------------------------------- helpers */

-- Whether an account is a team member. Security definer so policies on
-- clips, storage and profiles can ask without recursing into profile RLS.
create function private.is_member(uid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.member from public.profiles p where p.user_id = uid), false);
$$;

-- Redeems an invite for an account: one use per link, never by its maker.
create function private.redeem_invite(uid uuid, p_token text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  inv public.invites;
begin
  if uid is null or coalesce(p_token, '') = '' then return false; end if;
  select * into inv from public.invites
  where token = p_token and revoked_at is null and used_at is null
    and created_by <> uid and private.is_member(created_by)
  for update;
  if not found then return false; end if;

  update public.invites set used_by = uid, used_at = now() where id = inv.id;
  insert into public.profiles (user_id, role, member, invited_by)
  values (uid, inv.role, true, inv.created_by)
  on conflict (user_id) do update
    set member = true,
        -- An existing member keeps their role; a new joiner takes the invite's.
        role = case when public.profiles.member then public.profiles.role else excluded.role end,
        invited_by = coalesce(public.profiles.invited_by, excluded.invited_by);
  return true;
end $$;

-- New accounts get a profile. A sign-up from an invite link carries the token
-- in its metadata and joins the team straight away.
create function private.on_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (user_id, display_name)
  values (new.id, left(trim(coalesce(new.raw_user_meta_data->>'display_name', '')), 60))
  on conflict (user_id) do nothing;
  perform private.redeem_invite(new.id, new.raw_user_meta_data->>'invite_token');
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.on_new_user();

revoke execute on all functions in schema private from public, anon, authenticated;
grant usage on schema private to authenticated;
grant execute on function private.is_member(uuid) to authenticated;

/* ----------------------------------------------------------- RPCs */

-- What an invite link shows before sign-in: who sent it and for which role.
create function public.invite_info(p_token text)
returns table (inviter text, role text, valid boolean)
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(p.display_name, ''), 'A VertLab athlete'), i.role,
         i.revoked_at is null and i.used_at is null and private.is_member(i.created_by)
  from public.invites i
  left join public.profiles p on p.user_id = i.created_by
  where i.token = p_token;
$$;

-- Joins the team with an invite while signed in.
create function public.accept_invite(p_token text) returns boolean
language sql security definer set search_path = '' as $$
  select private.redeem_invite((select auth.uid()), p_token);
$$;

-- Makes sure the signed-in account has a profile (accounts made before the
-- trigger existed always do, but this keeps the client simple).
create function public.ensure_profile() returns void
language sql security definer set search_path = '' as $$
  insert into public.profiles (user_id) values ((select auth.uid()))
  on conflict (user_id) do nothing;
$$;

revoke execute on function public.invite_info(text), public.accept_invite(text),
  public.ensure_profile() from public;
grant execute on function public.invite_info(text) to anon, authenticated;
grant execute on function public.accept_invite(text), public.ensure_profile() to authenticated;

/* ------------------------------------------------------------------ RLS */

alter table public.profiles enable row level security;
alter table public.invites enable row level security;

revoke all on public.profiles, public.invites from anon, authenticated;

-- Profiles: your own, plus teammates' when you're on the team.
grant select on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;

create policy "read own profile" on public.profiles for select to authenticated
  using (user_id = (select auth.uid()));
create policy "read teammates" on public.profiles for select to authenticated
  using (member and private.is_member((select auth.uid())));
create policy "rename self" on public.profiles for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Invites: members make and stop their own links; tokens come from the trigger.
grant select, insert (role) on public.invites to authenticated;
grant update (revoked_at) on public.invites to authenticated;

create policy "read own invites" on public.invites for select to authenticated
  using (created_by = (select auth.uid()));
create policy "members invite" on public.invites for insert to authenticated
  with check (created_by = (select auth.uid()) and private.is_member((select auth.uid())));
create policy "stop own invites" on public.invites for update to authenticated
  using (created_by = (select auth.uid()))
  with check (created_by = (select auth.uid()));

-- Team showcase: members read each other's showcase clips. Writes stay
-- owner-only through the existing "own clips" policy.
create policy "team showcase" on public.clips for select to authenticated
  using (
    collection = 'showcase'
    and private.is_member((select auth.uid()))
    and private.is_member(user_id)
  );

create index clips_showcase on public.clips (created_at desc) where collection = 'showcase';
create index clips_video_path on public.clips (video_path) where collection = 'showcase';

-- And their videos, so a signed URL can be made for playback.
create policy "team showcase files: read" on storage.objects for select to authenticated
  using (
    bucket_id = 'clips'
    and private.is_member((select auth.uid()))
    and exists (
      select 1 from public.clips c
      where c.video_path = objects.name and c.collection = 'showcase'
        and private.is_member(c.user_id)
    )
  );
