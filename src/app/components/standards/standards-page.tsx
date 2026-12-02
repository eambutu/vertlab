import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { Check, ChevronRight } from "lucide-react";
import { BackHeader, ListCard, Page, SectionLabel } from "../library/parts";
import { Skeleton } from "../ui/skeleton";
import { cn } from "../ui/utils";
import { dayShort, plural } from "../../lib/format";
import { parseMode } from "../../lib/metrics";
import type { HeightUnit } from "../../lib/metrics";
import { useClips, useUnit, useWeightUnit } from "../../lib/store";
import type { Clip, WeightUnit } from "../../lib/store";
import {
  STANDARDS,
  athleteNumbers,
  groupIndexFor,
  nextRung,
  setStandardsProfile,
  useStandardsProfile,
} from "../../lib/standards";
import type { AthleteNumbers, StandardKey, StandardRow, StandardsProfile } from "../../lib/standards";

const CM_PER_IN = 2.54;

/** 27″, or 69 in centimetres; `signed` adds a + for gains. */
function length(inches: number, unit: HeightUnit, signed = false) {
  const v = unit === "cm" ? Math.round(inches * CM_PER_IN) : Math.round(inches * 10) / 10;
  const text = `${signed && v > 0 ? "+" : ""}${v}`;
  return unit === "cm" ? text : `${text}″`;
}

const COLUMNS: { key: StandardKey; label: string }[] = [
  { key: "std", label: "Stand" },
  { key: "gain", label: "Gain" },
  { key: "sq", label: "Squat" },
  { key: "cl", label: "Clean" },
  { key: "rsi", label: "RSI" },
];

function cell(key: StandardKey, v: number | undefined, unit: HeightUnit) {
  if (v === undefined) return "—";
  if (key === "std") return length(v, unit);
  if (key === "gain") return length(v, unit, true);
  if (key === "rsi") return v.toFixed(2);
  return `${v.toFixed(2)}×`;
}

/** Best analyzed result of one exercise in the library. */
function best(clips: Clip[], modeId: string) {
  let top: Clip | undefined;
  let count = 0;
  for (const c of clips) {
    if (parseMode(c.mode).id !== modeId || !c.summary) continue;
    count += 1;
    if (!top || c.summary.value > top.summary!.value) top = c;
  }
  return top ? { clip: top, value: top.summary!.value, count } : undefined;
}

function Ladder({ me, unit }: { me: AthleteNumbers; unit: HeightUnit }) {
  const mine = me.approach !== undefined ? groupIndexFor(me.approach) : undefined;
  const rows = [STANDARDS.reference, ...[...STANDARDS.groups].reverse()];
  const th = "px-1 pb-2 text-right text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground";
  return (
    <div className="overflow-hidden rounded-2xl border border-black/8 bg-white px-1.5 pb-2 pt-3.5">
      <table className="w-full border-collapse font-mono text-[12px] tabular-nums">
        <thead>
          <tr>
            <th className={cn(th, "pl-2.5 text-left")}>Approach</th>
            {COLUMNS.map((c) => (
              <th key={c.key} className={th}>{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((g) => {
            const current = mine !== undefined && g === STANDARDS.groups[mine];
            return [
              <tr
                key={g.name}
                className={cn(
                  "border-t border-black/[0.06]",
                  current && "bg-orange-50/70",
                  g.reference && "italic text-zinc-400",
                )}
              >
                <td className="py-2 pl-2.5 pr-1 text-left font-sans">
                  <span className={cn("block text-[12.5px] font-semibold", current && "font-bold")}>{g.name}</span>
                  <span className="block text-[10px] not-italic text-muted-foreground">
                    {g.n.toLocaleString()} {g.n === 1 ? "athlete" : "athletes"}
                  </span>
                </td>
                {COLUMNS.map((c) => (
                  <td key={c.key} className="px-1 py-2 text-right">{cell(c.key, g[c.key], unit)}</td>
                ))}
              </tr>,
              current && (
                <tr key="you" className="bg-orange-700 font-semibold text-white">
                  <td className="rounded-l-[10px] py-2.5 pl-2.5 pr-1 text-left font-sans text-[12.5px]">
                    You · {length(me.approach!, unit)}
                  </td>
                  {COLUMNS.map((c, i) => (
                    <td
                      key={c.key}
                      className={cn("px-1 py-2.5 text-right", i === COLUMNS.length - 1 && "rounded-r-[10px]")}
                    >
                      {cell(c.key, me[c.key], unit)}
                    </td>
                  ))}
                </tr>
              ),
            ];
          })}
        </tbody>
      </table>
      <p className="px-2.5 pt-2 font-sans text-[11px] text-muted-foreground">
        Group medians. Squat and clean are × bodyweight.
      </p>
    </div>
  );
}

const GAP_ROWS: { key: StandardKey; label: string }[] = [
  { key: "std", label: "Standing vertical" },
  { key: "gain", label: "Approach gain" },
  { key: "sq", label: "Back squat" },
  { key: "cl", label: "Power clean" },
  { key: "rsi", label: "10-5 RSI" },
];

function NextRung({ me, profile, unit }: {
  me: AthleteNumbers;
  profile: StandardsProfile;
  unit: HeightUnit;
}) {
  const target = nextRung(groupIndexFor(me.approach!));
  const rows = GAP_ROWS.filter((r) => target[r.key] !== undefined);
  return (
    <section className="space-y-2">
      <div className="flex items-baseline justify-between px-1">
        <SectionLabel>To reach {target.name}</SectionLabel>
        <span className="text-xs text-muted-foreground">
          {target.reference ? `${target.n} athletes` : "what the next group does"}
        </span>
      </div>
      <ListCard>
        {rows.map(({ key, label }) => (
          <div key={key} className="flex min-h-12 items-center justify-between gap-3 px-3.5">
            <span className="text-[15px]">{label}</span>
            <Gap gapKey={key} mine={me[key]} target={target} profile={profile} unit={unit} />
          </div>
        ))}
      </ListCard>
    </section>
  );
}

function Gap({ gapKey, mine, target, profile, unit }: {
  gapKey: StandardKey;
  mine: number | undefined;
  target: StandardRow;
  profile: StandardsProfile;
  unit: HeightUnit;
}) {
  const goal = target[gapKey]!;
  if (mine === undefined) {
    const text = gapKey === "rsi" ? "No 10-5 clip yet" : "Add below";
    return <span className="text-sm text-muted-foreground">{text} · {cell(gapKey, goal, unit)}</span>;
  }
  const need = goal - mine;
  if (need <= 0) {
    return (
      <span className="flex items-center gap-1 font-mono text-sm font-semibold text-green-700">
        <Check className="size-4" /> there
      </span>
    );
  }
  let text: string;
  if (gapKey === "std" || gapKey === "gain") text = length(need, unit, true);
  else if (gapKey === "rsi") text = `+${need.toFixed(2)}`;
  else {
    const lift = profile.bodyweight ? Math.ceil((need * profile.bodyweight) / 5) * 5 : undefined;
    text = `+${need.toFixed(2)}× BW${lift ? ` · ${lift} ${profile.weightUnit}` : ""}`;
  }
  return <span className="font-mono text-sm font-semibold text-orange-700">{text}</span>;
}

/** A number typed in, saved as you type. Blank clears it. */
function NumberField({ label, value, suffix, onChange }: {
  label: string;
  value: number | undefined;
  suffix: string;
  onChange: (value: number | undefined) => void;
}) {
  const [text, setText] = useState(value === undefined ? "" : String(value));
  // Follow outside changes (such as a unit switch) unless they match what's typed.
  const parsed = parseFloat(text);
  const shown = (isFinite(parsed) ? parsed : undefined) === value ? text : value === undefined ? "" : String(value);
  return (
    <label className="flex min-h-14 items-center gap-3 px-3.5">
      <span className="flex-1 text-[15px]">{label}</span>
      <input
        inputMode="decimal"
        value={shown}
        placeholder="—"
        onChange={(e) => {
          const t = e.target.value.replace(",", ".");
          if (!/^\d*\.?\d*$/.test(t)) return;
          setText(t);
          const n = parseFloat(t);
          onChange(isFinite(n) && n > 0 ? n : undefined);
        }}
        className="h-10 w-20 rounded-lg border border-black/12 bg-white px-2.5 text-right font-mono text-[15px] tabular-nums outline-none focus-visible:border-zinc-400 focus-visible:ring-[3px] focus-visible:ring-zinc-300/60"
      />
      <span className="w-6 text-sm text-muted-foreground">{suffix}</span>
    </label>
  );
}

function FromClip({ label, result, format, empty }: {
  label: string;
  result: ReturnType<typeof best>;
  format: (v: number) => string;
  empty: string;
}) {
  if (!result) {
    return (
      <div className="flex min-h-14 items-center gap-3 px-3.5">
        <span className="flex-1 text-[15px]">{label}</span>
        <span className="text-sm text-muted-foreground">{empty}</span>
      </div>
    );
  }
  return (
    <Link to={`/clip/${result.clip.id}`} className="flex min-h-14 items-center gap-3 px-3.5 hover:bg-zinc-50">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-[15px]">{label}</span>
        <span className="text-xs text-muted-foreground">
          {dayShort(result.clip.day)} · best of {plural(result.count, "clip")}
        </span>
      </span>
      <span className="font-mono text-[15px] font-semibold tabular-nums">{format(result.value)}</span>
      <ChevronRight className="size-4 text-zinc-400" />
    </Link>
  );
}

function YourNumbers({ approach, rsi, profile, unit }: {
  approach: ReturnType<typeof best>;
  rsi: ReturnType<typeof best>;
  profile: StandardsProfile;
  unit: HeightUnit;
}) {
  const weightUnit = profile.weightUnit;
  const standing = profile.standingIn === undefined
    ? undefined
    : unit === "cm" ? Math.round(profile.standingIn * CM_PER_IN) : profile.standingIn;
  return (
    <section className="space-y-2">
      <SectionLabel>Your numbers</SectionLabel>
      <ListCard>
        <FromClip
          label="Best approach"
          result={approach}
          format={(v) => length(v, unit)}
          empty="Analyze an approach jump"
        />
        <FromClip label="Best 10-5 RSI" result={rsi} format={(v) => v.toFixed(2)} empty="No 10-5 clip yet" />
        <NumberField
          label="Standing vertical"
          value={standing}
          suffix={unit}
          onChange={(v) => setStandardsProfile({
            standingIn: v === undefined ? undefined : unit === "cm" ? v / CM_PER_IN : v,
          })}
        />
        <NumberField
          label="Bodyweight"
          value={profile.bodyweight}
          suffix={weightUnit}
          onChange={(v) => setStandardsProfile({ bodyweight: v })}
        />
        <NumberField
          label="Back squat"
          value={profile.squat}
          suffix={weightUnit}
          onChange={(v) => setStandardsProfile({ squat: v })}
        />
        <NumberField
          label="Power clean"
          value={profile.clean}
          suffix={weightUnit}
          onChange={(v) => setStandardsProfile({ clean: v })}
        />
      </ListCard>
      <p className="px-1 text-xs leading-relaxed text-muted-foreground">
        Typed numbers stay on this device. Approach and RSI come from your best analyzed clips.
      </p>
    </section>
  );
}

/** Keep typed weights in the viewer's weight unit. */
function useProfileInUnit(unit: WeightUnit) {
  const profile = useStandardsProfile();
  useEffect(() => {
    if (profile.weightUnit !== unit) setStandardsProfile({ weightUnit: unit });
  }, [profile.weightUnit, unit]);
  return profile;
}

export function StandardsPage() {
  const clips = useClips();
  const unit = useUnit();
  const profile = useProfileInUnit(useWeightUnit());
  const results = useMemo(() => {
    const library = clips?.filter((c) => !c.collection) ?? [];
    return { approach: best(library, "approach-jump"), rsi: best(library, "ten-five-rsi") };
  }, [clips]);
  const me = athleteNumbers(profile, { approach: results.approach?.value, rsi: results.rsi?.value });

  return (
    <Page className="space-y-5">
      <div>
        <BackHeader to="/" label="Back to library" title="Standards" />
        <p className="px-1 text-sm text-muted-foreground">
          Medians from {STANDARDS.athletes.toLocaleString()} athletes, grouped by approach vertical.
          {me.approach !== undefined && " Your row sits under your group."}
        </p>
      </div>
      {clips === undefined ? (
        <Skeleton className="h-[420px] rounded-2xl" />
      ) : (
        <>
          <Ladder me={me} unit={unit} />
          {me.approach !== undefined && <NextRung me={me} profile={profile} unit={unit} />}
          <YourNumbers approach={results.approach} rsi={results.rsi} profile={profile} unit={unit} />
          <p className="px-1 text-xs leading-relaxed text-muted-foreground">
            VertLab measures jump height from flight time on video. The benchmark may have been
            measured another way, such as a reach test, so treat small gaps loosely.
          </p>
        </>
      )}
    </Page>
  );
}
