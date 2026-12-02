// Jump standards: medians from a benchmark of athletes grouped by approach
// vertical. Swap standards-data.json to refresh them.
import { useSyncExternalStore } from "react";
import data from "./standards-data.json";
import type { WeightUnit } from "./store/types";
import { convertWeight } from "./weight";

export type StandardKey = "std" | "gain" | "sq" | "cl" | "rsi";

export interface StandardRow {
  name: string;
  /** Athletes behind the medians. */
  n: number;
  /** Lowest whole-inch approach in the group (0 for the bottom group). */
  min: number;
  /** Standing vertical, inches. */
  std?: number;
  /** Approach minus standing, inches. */
  gain: number;
  /** Back squat, × bodyweight. */
  sq: number;
  /** Power clean, × bodyweight. */
  cl: number;
  rsi: number;
  /** A small elite sample shown above the groups, not a group of its own. */
  reference?: boolean;
  note?: string;
}

/** "Under 24″" starts at 0; "24–29″" at 24; "40″+" at 40. */
function lowerBound(name: string) {
  if (/^under/i.test(name)) return 0;
  return parseInt(name, 10) || 0;
}

const groups: StandardRow[] = data.groups.map((g) => ({
  name: g.name.replace(/"/g, "″"),
  n: g.n,
  min: lowerBound(g.name),
  std: g.std,
  gain: g.gain,
  sq: g.sq,
  cl: g.cl,
  rsi: g.rsi,
}));

const reference: StandardRow = {
  name: data.thp50.name.replace(/"/g, "″"),
  n: data.thp50.n,
  min: data.thp50.x,
  gain: data.thp50.gain,
  sq: data.thp50.sq,
  cl: data.thp50.cl,
  rsi: data.thp50.rsi,
  reference: true,
  note: data.thp50.note,
};

export const STANDARDS = {
  athletes: data.athletes,
  generated: data.generated,
  /** Lowest approach first. */
  groups,
  reference,
};

/** Index of the group an approach jump (inches) falls in. */
export function groupIndexFor(approachIn: number): number {
  const whole = Math.floor(approachIn);
  let index = 0;
  groups.forEach((g, i) => {
    if (whole >= g.min) index = i;
  });
  return index;
}

/** The rung above a group: the next group, or the reference above the top one. */
export function nextRung(index: number): StandardRow {
  return groups[index + 1] ?? reference;
}

/* ---------- The athlete's own numbers ---------- */

/** Typed in on the standards screen; kept on this device. */
export interface StandardsProfile {
  /** Standing vertical, inches. */
  standingIn?: number;
  bodyweight?: number;
  squat?: number;
  clean?: number;
  /** Unit the three weights were entered in. */
  weightUnit: WeightUnit;
}

const PROFILE_KEY = "vertlab.standards";
const EMPTY: StandardsProfile = { weightUnit: "lb" };
const listeners = new Set<() => void>();
let cached: { raw: string | null; value: StandardsProfile } | undefined;

function positive(v: unknown) {
  return typeof v === "number" && isFinite(v) && v > 0 ? v : undefined;
}

function readProfile(): StandardsProfile {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(PROFILE_KEY);
  } catch {
    /* localStorage unavailable */
  }
  // useSyncExternalStore needs the same object back while nothing changed.
  if (cached && cached.raw === raw) return cached.value;
  let value = EMPTY;
  try {
    const p = raw ? JSON.parse(raw) : undefined;
    if (p && typeof p === "object") {
      value = {
        standingIn: positive(p.standingIn),
        bodyweight: positive(p.bodyweight),
        squat: positive(p.squat),
        clean: positive(p.clean),
        weightUnit: p.weightUnit === "kg" ? "kg" : "lb",
      };
    }
  } catch {
    /* Ignore a malformed value. */
  }
  cached = { raw, value };
  return value;
}

export function setStandardsProfile(patch: Partial<StandardsProfile>) {
  const current = readProfile();
  let next = { ...current, ...patch };
  // Keep all three weights in one unit so their ratios stay right.
  if (patch.weightUnit && patch.weightUnit !== current.weightUnit) {
    const conv = (v?: number) => v === undefined ? v : convertWeight(v, current.weightUnit, patch.weightUnit!);
    next = {
      ...next,
      bodyweight: patch.bodyweight ?? conv(current.bodyweight),
      squat: patch.squat ?? conv(current.squat),
      clean: patch.clean ?? conv(current.clean),
    };
  }
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(next));
  } catch {
    /* localStorage unavailable */
  }
  listeners.forEach((l) => l());
}

export function useStandardsProfile(): StandardsProfile {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    readProfile,
    () => EMPTY,
  );
}

/** The athlete's numbers in the same terms as a standards row. */
export type AthleteNumbers = Partial<Record<StandardKey, number>> & { approach?: number };

export function athleteNumbers(
  profile: StandardsProfile,
  best: { approach?: number; rsi?: number },
): AthleteNumbers {
  const { bodyweight, squat, clean, standingIn } = profile;
  return {
    approach: best.approach,
    rsi: best.rsi,
    std: standingIn,
    gain: best.approach !== undefined && standingIn !== undefined ? best.approach - standingIn : undefined,
    sq: bodyweight && squat ? squat / bodyweight : undefined,
    cl: bodyweight && clean ? clean / bodyweight : undefined,
  };
}
