import { useMemo, useState } from "react";
import { Link } from "react-router";
import { Bookmark, ChevronRight, Megaphone, Trophy, Users } from "lucide-react";
import { Skeleton } from "../ui/skeleton";
import { cn } from "../ui/utils";
import { plural } from "../../lib/format";
import { useUnit } from "../../lib/store";
import { nameOf, useProfile, useTeam } from "../../lib/team";
import type { TeamClip, Teammate } from "../../lib/team";
import { ClipRowLink, ListCard, SectionLabel } from "../library/parts";

const TONES = [
  "bg-orange-50 text-orange-800",
  "bg-violet-50 text-violet-800",
  "bg-emerald-50 text-emerald-800",
  "bg-rose-50 text-rose-800",
  "bg-amber-50 text-amber-900",
  "bg-teal-50 text-teal-800",
];
const DOTS = ["bg-orange-600", "bg-violet-600", "bg-emerald-600", "bg-rose-600", "bg-amber-600", "bg-teal-600"];
const COACH_TONE = "bg-sky-50 text-sky-800";
const COACH_DOT = "bg-sky-700";

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "?";
}

/** Stable color per person, coaches always sky. */
function useTones(people: Teammate[]) {
  return useMemo(() => {
    const athletes = people.filter((p) => p.role !== "coach").map((p) => p.userId).sort();
    return (p: Teammate) => {
      const i = athletes.indexOf(p.userId);
      return p.role === "coach"
        ? { tone: COACH_TONE, dot: COACH_DOT }
        : { tone: TONES[Math.max(i, 0) % TONES.length], dot: DOTS[Math.max(i, 0) % DOTS.length] };
    };
  }, [people]);
}

export function Avatar({ person, className, dot }: { person: Teammate; className?: string; dot: string }) {
  return (
    <span aria-hidden className={cn("inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white", dot, className)}>
      {initials(nameOf(person))}
    </span>
  );
}

function OwnerBadge({ clip, tone }: { clip: TeamClip; tone: string }) {
  const coach = clip.owner.role === "coach";
  const who = clip.mine ? "You" : coach ? `Coach ${nameOf(clip.owner).replace(/^coach\s+/i, "")}` : nameOf(clip.owner);
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1">
      <span className={cn("inline-flex w-fit max-w-full items-center gap-1 rounded-full px-1.5 py-px text-[11px] font-medium", tone)}>
        {coach && <Megaphone className="size-3 shrink-0" />}
        <span className="truncate">{who}</span>
      </span>
      {clip.showcaseKind === "reference" && (
        <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-zinc-100 px-1.5 py-px text-[11px] font-medium text-zinc-700">
          <Bookmark className="size-3 shrink-0" />
          <span className="truncate">{clip.credit || "Reference"}</span>
        </span>
      )}
    </span>
  );
}

const SECTIONS = [
  { id: "coach", label: "From coaches", Icon: Megaphone, test: (c: TeamClip) => c.owner.role === "coach" },
  { id: "best", label: "Athletes' best", Icon: Trophy, test: (c: TeamClip) => c.owner.role !== "coach" && c.showcaseKind === "mine" },
  { id: "ref", label: "References", Icon: Bookmark, test: (c: TeamClip) => c.owner.role !== "coach" && c.showcaseKind === "reference" },
] as const;

/** Everyone's showcase clips on the team, newest first, filterable by person. */
export function TeamFeed({ intro }: { intro?: "athlete" | "coach" }) {
  const unit = useUnit();
  const me = useProfile();
  const { view, error } = useTeam(!!me?.member);
  const [who, setWho] = useState<string | null>(null);
  const toneOf = useTones(view?.people ?? []);

  if (me && !me.member) {
    return (
      <div className="rounded-2xl border border-dashed border-black/15 p-6 text-center text-sm text-muted-foreground">
        The team showcase is for people on a team. Ask a teammate or your coach
        for an invite link, or start a team in Settings → Team.
      </div>
    );
  }
  if (error) {
    return (
      <div className="rounded-2xl border border-black/8 bg-white p-6 text-center text-sm text-muted-foreground">
        Couldn't load the team showcase. Check your connection and reload.
      </div>
    );
  }
  if (!view || !me) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-14 w-full rounded-2xl bg-black/5" />
        <Skeleton className="h-40 w-full rounded-2xl bg-black/5" />
      </div>
    );
  }

  const others = view.people.filter((p) => p.userId !== me.userId);
  const coaches = others.filter((p) => p.role === "coach");
  const athletes = others.filter((p) => p.role !== "coach");
  const posters = view.people.filter((p) => view.clips.some((c) => c.ownerId === p.userId));
  const clips = who ? view.clips.filter((c) => c.ownerId === who) : view.clips;

  return (
    <div className="flex flex-col gap-3">
      {intro === "athlete" && (
        <div className="flex items-center gap-3 rounded-2xl border border-black/8 bg-white px-3.5 py-3">
          <Users className="size-[18px] shrink-0 text-sky-700" />
          <p className="min-w-0 flex-1 text-[13px] leading-snug">
            {others.length === 0 ? (
              <>Only you so far. Invite your coach to share this showcase.</>
            ) : (
              <>
                Seen by{" "}
                {[
                  athletes.length ? plural(athletes.length, "athlete") : "",
                  coaches.length === 1 ? `Coach ${nameOf(coaches[0]).replace(/^coach\s+/i, "")}` : coaches.length ? `${coaches.length} coaches` : "",
                ].filter(Boolean).join(" and ")}
                . Your library stays private.
              </>
            )}
          </p>
          <Link to="/settings/team" className="shrink-0 rounded-full border border-black/10 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-zinc-50">
            Invite
          </Link>
        </div>
      )}

      {!me.displayName.trim() && (
        <Link to="/settings/team" className="flex items-center gap-2 rounded-2xl bg-amber-50 px-3.5 py-3 text-[13px] text-amber-950 hover:bg-amber-100/70">
          <span className="flex-1">Add your name so the team knows whose jumps are yours.</span>
          <ChevronRight className="size-4" />
        </Link>
      )}

      {posters.length > 1 && (
        <div role="radiogroup" aria-label="Whose clips" className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-0.5 [scrollbar-width:none]">
          {[null, ...posters].map((p) => {
            const on = who === (p?.userId ?? null);
            return (
              <button
                key={p?.userId ?? "all"}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setWho(p?.userId ?? null)}
                className={cn(
                  "flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium",
                  on ? "border-zinc-900 bg-zinc-900 text-white" : "border-black/10 bg-white hover:bg-zinc-50",
                )}
              >
                {p && <Avatar person={p} dot={toneOf(p).dot} className="size-[18px] text-[8px]" />}
                {p ? (p.userId === me.userId ? "You" : nameOf(p)) : "All"}
              </button>
            );
          })}
        </div>
      )}

      {clips.length === 0 && (
        <div className="rounded-2xl border border-dashed border-black/15 p-8 text-center text-sm text-muted-foreground">
          {intro === "coach"
            ? "No clips yet. When your athletes add jumps to their showcase, they show up here."
            : "Nothing in the team showcase yet."}
        </div>
      )}

      {SECTIONS.map(({ id, label, Icon, test }) => {
        const items = clips.filter(test);
        if (!items.length) return null;
        return (
          <section key={id} className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between pr-1 pt-1">
              <SectionLabel>
                <span className="inline-flex items-center gap-1.5"><Icon className="size-3.5" />{label}</span>
              </SectionLabel>
              <span className="text-xs text-muted-foreground">{plural(items.length, "jump")}</span>
            </div>
            <ListCard>
              {items.map((c) => (
                <div key={c.id} className="flex items-center pr-2">
                  <ClipRowLink
                    clip={c}
                    unit={unit}
                    to={c.mine ? `/clip/${c.id}` : `/team/${c.id}`}
                    badge={<OwnerBadge clip={c} tone={toneOf(c.owner).tone} />}
                  >
                    <ChevronRight className="mr-1 size-4 shrink-0 text-zinc-400" />
                  </ClipRowLink>
                </div>
              ))}
            </ListCard>
          </section>
        );
      })}
    </div>
  );
}
