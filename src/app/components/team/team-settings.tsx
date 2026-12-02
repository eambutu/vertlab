import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { ChevronRight, Loader2, Megaphone, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { BackHeader, ListCard, Page, SectionLabel } from "../library/parts";
import { LinkField, copyLink } from "../share/link-field";
import {
  createInvite,
  createTeam,
  inviteUrl,
  loadMyTeam,
  renameTeam,
  listInvites,
  loadCoaches,
  nameOf,
  stopInvite,
  updateDisplayName,
  useProfile,
  useTeam,
} from "../../lib/team";
import type { Invite, Role, Team, Teammate } from "../../lib/team";
import { useAuth } from "../../lib/auth";

function initials(name: string, email?: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length) return words.slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  return (email?.[0] ?? "?").toUpperCase();
}

/** Top of Settings: who you are, linking to /settings/team. */
export function ProfileCard() {
  const profile = useProfile();
  const auth = useAuth();
  const [coaches, setCoaches] = useState<Teammate[]>([]);
  const athleteMember = !!profile?.member && profile.role === "athlete";
  useEffect(() => {
    if (!athleteMember) return;
    let alive = true;
    loadCoaches().then((c) => { if (alive) setCoaches(c); }, () => {});
    return () => { alive = false; };
  }, [athleteMember]);

  const email = auth.status === "signed-in" ? auth.email : undefined;
  if (!profile && !email) return null;

  const name = profile?.displayName.trim() ?? "";
  const team = profile?.role === "coach"
    ? "Coach"
    : athleteMember && coaches.length
      ? `Coach ${nameOf(coaches[0])}${coaches.length > 1 ? ` +${coaches.length - 1}` : ""}`
      : "";
  const sub = [email, team].filter(Boolean).join(" · ");

  const body = (
    <>
      <span
        aria-hidden
        className="flex size-11 shrink-0 items-center justify-center rounded-full bg-stone-900 text-[15px] font-semibold text-white"
      >
        {initials(name, email)}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={name ? "truncate text-base font-semibold" : "truncate text-base font-semibold text-muted-foreground"}>
          {name || (profile ? "Add your name" : email)}
        </span>
        {(name || profile) && sub && (
          <span className="truncate text-[13px] text-muted-foreground">{sub}</span>
        )}
      </span>
    </>
  );

  return (
    <ListCard>
      {profile ? (
        <Link
          to="/settings/team"
          aria-label="Name, coach and team invites"
          className="flex min-h-[72px] items-center gap-3 py-3 pl-3.5 pr-3 hover:bg-zinc-50"
        >
          {body}
          <ChevronRight className="size-4 shrink-0 text-zinc-500" />
        </Link>
      ) : (
        <div className="flex min-h-[72px] items-center gap-3 py-3 pl-3.5 pr-3">{body}</div>
      )}
    </ListCard>
  );
}

function NameField() {
  const profile = useProfile();
  const [name, setName] = useState(profile?.displayName ?? "");
  const [saving, setSaving] = useState(false);
  useEffect(() => { setName(profile?.displayName ?? ""); }, [profile?.displayName]);
  const dirty = name.trim() !== (profile?.displayName ?? "");
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!dirty) return;
        setSaving(true);
        try {
          await updateDisplayName(name);
          toast.success("Name saved");
        } catch (err) {
          toast.error("Couldn't save your name", { description: err instanceof Error ? err.message : undefined });
        } finally {
          setSaving(false);
        }
      }}
    >
      <Input
        aria-label="Your name"
        value={name}
        maxLength={60}
        placeholder={profile?.role === "coach" ? "e.g. Coach Sam" : "e.g. Phil K."}
        onChange={(e) => setName(e.target.value)}
        className="h-11 flex-1 rounded-xl border-black/15 bg-white"
      />
      <Button type="submit" className="h-11 rounded-xl px-4" disabled={!dirty || saving}>
        {saving && <Loader2 className="size-4 animate-spin" />} Save
      </Button>
    </form>
  );
}

/** For accounts not on a team: name a new team and join it. */
function StartTeam() {
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  return (
    <section className="flex flex-col gap-1.5">
      <SectionLabel>Your team</SectionLabel>
      <form
        className="flex flex-col gap-3 rounded-2xl border border-black/8 bg-white p-3.5"
        onSubmit={async (e) => {
          e.preventDefault();
          setSaving(true);
          try {
            await createTeam(name);
            toast.success("Team started. Invite your athletes and coaches below.");
          } catch (err) {
            toast.error("Couldn't start a team", { description: err instanceof Error ? err.message : undefined });
          } finally {
            setSaving(false);
          }
        }}
      >
        <p className="text-[13px] leading-snug text-muted-foreground">
          You're not on a team yet. Open an invite link from a teammate or coach
          to join theirs, or start your own and invite people to it.
        </p>
        <Input
          aria-label="Team name"
          value={name}
          maxLength={60}
          placeholder="e.g. Westside Jumps"
          onChange={(e) => setName(e.target.value)}
          className="h-11 rounded-xl border-black/15 bg-white"
        />
        <Button type="submit" className="h-11 rounded-xl" disabled={saving || !name.trim()}>
          {saving && <Loader2 className="size-4 animate-spin" />} Start a team
        </Button>
      </form>
    </section>
  );
}

function TeamNameField({ team, onSaved }: { team: Team; onSaved: (t: Team) => void }) {
  const [name, setName] = useState(team.name);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setName(team.name); }, [team.name]);
  const dirty = name.trim() !== team.name;
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!dirty) return;
        setSaving(true);
        try {
          await renameTeam(team.id, name);
          onSaved({ ...team, name: name.trim().slice(0, 60) });
          toast.success("Team name saved");
        } catch (err) {
          toast.error("Couldn't save the team name", { description: err instanceof Error ? err.message : undefined });
        } finally {
          setSaving(false);
        }
      }}
    >
      <Input
        aria-label="Team name"
        value={name}
        maxLength={60}
        placeholder="Name your team"
        onChange={(e) => setName(e.target.value)}
        className="h-11 flex-1 rounded-xl border-black/15 bg-white"
      />
      <Button type="submit" className="h-11 rounded-xl px-4" disabled={!dirty || saving}>
        {saving && <Loader2 className="size-4 animate-spin" />} Save
      </Button>
    </form>
  );
}

/** /settings/team: your name, team members and invite links. */
export function TeamSettingsPage() {
  const profile = useProfile();
  const { view } = useTeam(!!profile?.member);
  const [invites, setInvites] = useState<Invite[] | undefined>(undefined);
  const [role, setRole] = useState<Role>("coach");
  const [creating, setCreating] = useState(false);
  const [fresh, setFresh] = useState<Invite | null>(null);
  const [team, setTeam] = useState<Team | null>(null);
  useEffect(() => {
    if (!profile?.member) return;
    let alive = true;
    loadMyTeam().then((t) => { if (alive) setTeam(t); }, () => {});
    return () => { alive = false; };
  }, [profile?.member]);

  const reload = useCallback(() => {
    listInvites().then(setInvites, () => setInvites([]));
  }, []);
  useEffect(() => { if (profile?.member) reload(); }, [profile?.member, reload]);

  const people = view?.people ?? [];
  const nameById = new Map(people.map((p) => [p.userId, nameOf(p)]));
  const open = (invites ?? []).filter((i) => !i.usedAt);

  return (
    <Page>
      <BackHeader to="/settings" label="Back to settings" title="Team" />
      <div className="flex flex-col gap-[18px] pt-2">
        <section className="flex flex-col gap-1.5">
          <SectionLabel>Your name</SectionLabel>
          <NameField />
          <p className="px-1 text-xs text-muted-foreground">Shown on clips you add to the team showcase.</p>
        </section>

        {profile && !profile.member && <StartTeam />}

        {profile?.member && (
          <>
            {team && (
              <section className="flex flex-col gap-1.5">
                <SectionLabel>Team name</SectionLabel>
                <TeamNameField team={team} onSaved={setTeam} />
              </section>
            )}

            <section className="flex flex-col gap-1.5">
              <SectionLabel>Invite someone</SectionLabel>
              <div className="flex flex-col gap-3 rounded-2xl border border-black/8 bg-white p-3.5">
                <p className="text-[13px] leading-snug text-muted-foreground">
                  An invite link works once. Whoever opens it can create an account
                  and see everyone's showcase clips. Libraries always stay private.
                </p>
                <ToggleGroup
                  type="single"
                  aria-label="Invite as"
                  value={role}
                  onValueChange={(v) => v && setRole(v as Role)}
                  className="grid w-full grid-cols-2 gap-1 rounded-xl bg-black/[0.07] p-1"
                >
                  {(["coach", "athlete"] as const).map((r) => (
                    <ToggleGroupItem
                      key={r}
                      value={r}
                      className="h-9 rounded-[9px]! text-[13px] font-semibold text-zinc-600 hover:bg-transparent data-[state=on]:bg-white data-[state=on]:text-foreground data-[state=on]:shadow-sm"
                    >
                      {r === "coach" ? "A coach" : "An athlete"}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
                {fresh ? (
                  <LinkField url={inviteUrl(fresh.token)} />
                ) : null}
                <Button
                  className="h-11 rounded-xl"
                  disabled={creating}
                  onClick={async () => {
                    setCreating(true);
                    try {
                      const inv = await createInvite(role);
                      setFresh(inv);
                      reload();
                      await copyLink(inviteUrl(inv.token));
                    } catch (err) {
                      toast.error("Couldn't make an invite", { description: err instanceof Error ? err.message : undefined });
                    } finally {
                      setCreating(false);
                    }
                  }}
                >
                  {creating && <Loader2 className="size-4 animate-spin" />}
                  {fresh ? "Make another link" : "Make invite link"}
                </Button>
              </div>
            </section>

            {open.length > 0 && (
              <section className="flex flex-col gap-1.5">
                <SectionLabel>Unused invites</SectionLabel>
                <ListCard>
                  {open.map((i) => (
                    <div key={i.id} className="flex items-center gap-2 py-2.5 pl-3.5 pr-1.5">
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="text-sm font-medium">{i.role === "coach" ? "Coach invite" : "Athlete invite"}</span>
                        <span className="truncate text-xs text-muted-foreground">Made {new Date(i.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
                      </span>
                      <Button variant="ghost" className="h-10 rounded-lg px-3 text-[13px]" onClick={() => copyLink(inviteUrl(i.token))}>
                        Copy
                      </Button>
                      <Button
                        variant="ghost"
                        className="h-10 rounded-lg px-3 text-[13px] text-red-700 hover:bg-red-50 hover:text-red-700"
                        onClick={async () => {
                          try {
                            await stopInvite(i.id);
                            if (fresh?.id === i.id) setFresh(null);
                            reload();
                            toast.success("Invite stopped");
                          } catch {
                            toast.error("Couldn't stop the invite");
                          }
                        }}
                      >
                        Stop
                      </Button>
                    </div>
                  ))}
                </ListCard>
              </section>
            )}

            <section className="flex flex-col gap-1.5">
              <SectionLabel>{team?.name ? `On ${team.name}` : "On the team"}</SectionLabel>
              <ListCard>
                {people
                  .slice()
                  .sort((a, b) => (a.role === b.role ? nameOf(a).localeCompare(nameOf(b)) : a.role === "coach" ? -1 : 1))
                  .map((p) => (
                    <div key={p.userId} className="flex min-h-12 items-center gap-3 px-3.5">
                      {p.role === "coach"
                        ? <Megaphone className="size-4 text-sky-700" />
                        : <Users className="size-4 text-zinc-500" />}
                      <span className="flex-1 truncate text-[15px]">
                        {nameOf(p)}{p.userId === profile.userId ? " (you)" : ""}
                      </span>
                      <span className="text-xs text-muted-foreground">{p.role === "coach" ? "Coach" : "Athlete"}</span>
                    </div>
                  ))}
                {people.length === 0 && <div className="p-4 text-sm text-muted-foreground">Loading…</div>}
              </ListCard>
              {invites?.some((i) => i.usedAt) && (
                <p className="px-1 text-xs text-muted-foreground">
                  Joined from your links: {invites.filter((i) => i.usedAt).map((i) => (i.usedBy && nameById.get(i.usedBy)) || "someone").join(", ")}
                </p>
              )}
            </section>
          </>
        )}
      </div>
    </Page>
  );
}
