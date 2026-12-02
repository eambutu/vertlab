-- Separate teams. Until now every invited account joined one global team.
-- Each account is on at most one team; teammates see each other's profiles
-- and showcase clips. Accounts without a team can start one.

create table public.teams (
  id          uuid primary key default gen_random_uuid(),
  name        text not null default '' check (char_length(name) <= 60),
  created_by  uuid references auth.users on delete set null,
  created_at  timestamptz not null default now()
);

create index teams_created_by on public.teams (created_by);

alter table public.profiles add column team_id uuid references public.teams on delete set null;
create index profiles_team on public.profiles (team_id);

-- `member` now just mirrors whether the account is on a team, so the app
-- and older clients keep reading it.
create function private.sync_member() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.member := new.team_id is not null;
  return new;
end $$;

-- Existing members become the first team, owned by its earliest member.
do $$
declare
  t uuid;
begin
  if exists (select 1 from public.profiles where member) then
    insert into public.teams (name, created_by)
    values ('', (select user_id from public.profiles where member order by created_at limit 1))
    returning id into t;
    update public.profiles set team_id = t where member;
  end if;
end $$;

create trigger profiles_sync_member before insert or update on public.profiles
  for each row execute function private.sync_member();

/* ------------------------------------------------------------- helpers */

create function private.team_of(uid uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select p.team_id from public.profiles p where p.user_id = uid;
$$;

create or replace function private.is_member(uid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.team_of(uid) is not null;
$$;

create function private.same_team(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.team_of(a) = private.team_of(b), false);
$$;

-- Redeems an invite: joins the inviter's team. One use per link, never by
-- its maker, and only for an account that isn't on a team yet.
create or replace function private.redeem_invite(uid uuid, p_token text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  inv public.invites;
  team uuid;
begin
  if uid is null or coalesce(p_token, '') = '' or private.is_member(uid) then return false; end if;
  select * into inv from public.invites
  where token = p_token and revoked_at is null and used_at is null and created_by <> uid
  for update;
  if not found then return false; end if;
  team := private.team_of(inv.created_by);
  if team is null then return false; end if;

  update public.invites set used_by = uid, used_at = now() where id = inv.id;
  insert into public.profiles (user_id, role, team_id, invited_by)
  values (uid, inv.role, team, inv.created_by)
  on conflict (user_id) do update
    set team_id = excluded.team_id,
        role = excluded.role,
        invited_by = coalesce(public.profiles.invited_by, excluded.invited_by);
  return true;
end $$;

revoke execute on function private.team_of(uuid), private.same_team(uuid, uuid),
  private.sync_member() from public, anon;
grant execute on function private.team_of(uuid), private.same_team(uuid, uuid) to authenticated;

/* ------------------------------------------------------------ RLS */

alter table public.teams enable row level security;
revoke all on public.teams from anon, authenticated;
grant select on public.teams to authenticated;
grant update (name) on public.teams to authenticated;

create policy "read own team" on public.teams for select to authenticated
  using (id = private.team_of((select auth.uid())));
create policy "rename own team" on public.teams for update to authenticated
  using (id = private.team_of((select auth.uid())))
  with check (id = private.team_of((select auth.uid())));

drop policy "read teammates" on public.profiles;
create policy "read teammates" on public.profiles for select to authenticated
  using (team_id = private.team_of((select auth.uid())));

drop policy "team showcase" on public.clips;
create policy "team showcase" on public.clips for select to authenticated
  using (collection = 'showcase' and private.same_team((select auth.uid()), user_id));

drop policy "team showcase files: read" on storage.objects;
create policy "team showcase files: read" on storage.objects for select to authenticated
  using (
    bucket_id = 'clips'
    and private.is_member((select auth.uid()))
    and exists (
      select 1 from public.clips c
      where c.video_path = objects.name and c.collection = 'showcase'
        and private.same_team((select auth.uid()), c.user_id)
    )
  );

/* ------------------------------------------------------------ RPCs */

-- Starts a team for an account that isn't on one.
create function public.create_team(p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  t uuid;
begin
  if uid is null then raise exception 'Sign in to start a team'; end if;
  if private.is_member(uid) then raise exception 'You''re already on a team'; end if;
  insert into public.teams (name, created_by)
  values (left(trim(coalesce(p_name, '')), 60), uid) returning id into t;
  insert into public.profiles (user_id, team_id) values (uid, t)
  on conflict (user_id) do update set team_id = excluded.team_id;
  return t;
end $$;

revoke execute on function public.create_team(text) from public, anon;
grant execute on function public.create_team(text) to authenticated;
