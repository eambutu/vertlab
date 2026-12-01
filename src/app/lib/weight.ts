import type { WeightUnit } from "./store/types";

export const WEIGHT_STEP = 5;
export const WEIGHT_MAX = 2000;
const LB_PER_KG = 2.20462;

/** Converts between pounds and kilograms, rounded to the nearest half. */
export function convertWeight(value: number, from: WeightUnit, to: WeightUnit) {
  if (from === to) return value;
  const converted = from === "kg" ? value * LB_PER_KG : value / LB_PER_KG;
  return Math.round(converted * 2) / 2;
}

/** "135 lb", in the viewer's unit. Undefined for bodyweight. */
export function formatWeight(
  clip: { weight?: number | null; weightUnit?: WeightUnit | null },
  unit: WeightUnit,
) {
  if (clip.weight == null || !clip.weightUnit || clip.weight <= 0) return undefined;
  return `${convertWeight(clip.weight, clip.weightUnit, unit)} ${unit}`;
}

/** Steps to the next multiple of 5 up or down, so 62 + 5 is 65. */
export function stepWeight(value: number, direction: 1 | -1) {
  const next = direction > 0
    ? Math.floor(value / WEIGHT_STEP) * WEIGHT_STEP + WEIGHT_STEP
    : Math.ceil(value / WEIGHT_STEP) * WEIGHT_STEP - WEIGHT_STEP;
  return Math.min(WEIGHT_MAX, Math.max(0, next));
}
