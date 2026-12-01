import { useEffect, useRef, useState } from "react";
import { Check, Minus, Plus } from "lucide-react";
import { toast } from "sonner";
import { ANALYSIS_OPTIONS } from "../../lib/exercise-types";
import { composeMode, parseMode, summarize, CUSTOM_LABEL_MAX } from "../../lib/metrics";
import { localDay, store, useWeightUnit, type Clip, type ClipPatch, type LastWeight, type WeightUnit } from "../../lib/store";
import { WEIGHT_MAX, convertWeight, stepWeight } from "../../lib/weight";
import { dayShort } from "../../lib/format";
import { Drawer, DrawerContent, DrawerTitle, DrawerDescription } from "../ui/drawer";

/** Where the weight shown came from, for the hint under the stepper. */
type WeightSource = { kind: "clip" } | { kind: "last"; last: LastWeight } | { kind: "none" } | { kind: "edited" };

/** The newest weight for `mode`: from clips already loaded (which include unsynced edits) or the store. */
async function findLastWeight(mode: string, clip: Clip, clips: Clip[]): Promise<LastWeight | undefined> {
  const loaded = clips.find(c => c.id !== clip.id && c.mode === mode && c.collection !== "showcase"
    && c.weight != null && c.weight > 0 && c.weightUnit);
  const fromLoaded = loaded ? { weight: loaded.weight!, unit: loaded.weightUnit!, createdAt: loaded.createdAt } : undefined;
  const fromStore = await store.lastWeight(mode, clip.id).catch(() => undefined);
  if (!fromStore) return fromLoaded;
  if (!fromLoaded) return fromStore;
  return fromLoaded.createdAt >= fromStore.createdAt ? fromLoaded : fromStore;
}

function clipWeight(clip: Clip, unit: WeightUnit) {
  return clip.weight != null && clip.weight > 0 && clip.weightUnit
    ? convertWeight(clip.weight, clip.weightUnit, unit) : 0;
}

export function ExercisePicker({ clip, clips, close }: { clip: Clip; clips: Clip[]; close: () => void }) {
  const unit = useWeightUnit();
  const [saved, setSaved] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [editing, setEditing] = useState(false);
  const [mode, setMode] = useState(clip.mode);
  const [weight, setWeight] = useState(() => clipWeight(clip, unit));
  const [weightText, setWeightText] = useState<string | null>(null);
  const [source, setSource] = useState<WeightSource>(clip.weight ? { kind: "clip" } : { kind: "none" });
  const busy = useRef(false);
  const touched = useRef(false);
  const lookup = useRef(0);
  const [saving, setSaving] = useState(false);
  const parsed = parseMode(mode);

  useEffect(() => {
    let active = true;
    store.recentCustomModes().then(modes => { if (active) setSaved(modes); }).catch(() => {});
    return () => { active = false; };
  }, []);

  // Fill in the weight from the last time this exercise was done, until the
  // person sets one themselves. The clip's own weight wins for its own exercise.
  useEffect(() => {
    if (touched.current) return;
    if (mode === clip.mode && clip.weight) {
      setWeight(clipWeight(clip, unit));
      setSource({ kind: "clip" });
      return;
    }
    const request = ++lookup.current;
    void findLastWeight(mode, clip, clips).then(last => {
      if (request !== lookup.current || touched.current) return;
      setWeight(last ? convertWeight(last.weight, last.unit, unit) : 0);
      setSource(last ? { kind: "last", last } : { kind: "none" });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, unit]);

  const recent = [...new Set([mode, clip.mode, ...clips.map(c => c.mode), ...saved]
    .filter(m => m.startsWith("custom:")))].slice(0, 12);

  function changeWeight(next: number) {
    touched.current = true;
    lookup.current++;
    setWeight(Math.min(WEIGHT_MAX, Math.max(0, next)));
    setWeightText(null);
    setSource({ kind: "edited" });
  }

  async function save() {
    if (busy.current) return;
    const original = clipWeight(clip, unit);
    const patch: ClipPatch = {};
    if (mode !== clip.mode) patch.mode = mode;
    if (weight !== original) {
      patch.weight = weight > 0 ? weight : null;
      patch.weightUnit = weight > 0 ? unit : null;
    }
    if (!Object.keys(patch).length) { close(); return; }
    busy.current = true;
    setSaving(true);
    try {
      const current = await store.getClip(clip.id);
      if (!current) throw new Error("Missing clip");
      if (patch.mode) patch.summary = summarize(mode, current.keyframes);
      await store.updateClip(clip.id, patch);
      close();
      toast.success(patch.mode ? "Exercise updated" : "Weight updated");
    } catch {
      toast.error("Couldn’t update this exercise. Try again.");
      busy.current = false;
      setSaving(false);
    }
  }

  const hint = source.kind === "last"
    ? `Last time: ${convertWeight(source.last.weight, source.last.unit, unit)} ${unit} on ${dayShort(localDay(new Date(source.last.createdAt)))}`
    : weight === 0 ? "Bodyweight" : null;

  return <Drawer open onOpenChange={open => { if (!open && !busy.current) close(); }}>
    <DrawerContent className="mx-auto max-w-lg rounded-t-3xl bg-white px-5 pb-6">
      <header className="pb-4 pt-4">
        <DrawerTitle className="text-xl font-semibold tracking-tight">Change exercise</DrawerTitle>
        <DrawerDescription className="truncate text-sm">{clip.title}</DrawerDescription>
      </header>
      <div className="space-y-4 overflow-y-auto pb-2" data-vaul-no-drag>
        <section aria-label="Custom exercises">
          <h3 className="mb-2 text-xs font-semibold text-zinc-600">Custom exercises</h3>
          <div className="flex flex-wrap gap-2">
            {recent.map(m => <button type="button" key={m} disabled={saving} aria-pressed={m === mode}
              onClick={() => setMode(m)}
              className="inline-flex min-h-10 max-w-full items-center gap-1.5 rounded-full border border-zinc-200 bg-zinc-50 px-3.5 text-sm font-medium aria-pressed:border-zinc-900 aria-pressed:bg-zinc-900 aria-pressed:text-white">
              {m === mode && <Check className="size-4 shrink-0" />}<span className="truncate">{parseMode(m).label}</span>
            </button>)}
            <button type="button" disabled={saving} onClick={() => setEditing(true)}
              className="inline-flex min-h-10 items-center gap-1 rounded-full border border-dashed border-zinc-400 px-3 text-sm"><Plus className="size-4" /> New label</button>
          </div>
          {editing && <form className="mt-3 flex gap-2" onSubmit={e => {
            e.preventDefault();
            if (!name.trim()) return;
            setMode(composeMode("custom", { label: name }));
            setName("");
            setEditing(false);
          }}>
            <input autoFocus aria-label="Exercise name" placeholder="Exercise name" maxLength={CUSTOM_LABEL_MAX} value={name} onChange={e => setName(e.target.value)} className="min-w-0 flex-1 rounded-xl border px-3 py-2" />
            <button disabled={!name.trim() || saving} className="rounded-xl bg-zinc-900 px-4 text-sm font-medium text-white disabled:opacity-40">Add</button>
          </form>}
        </section>
        <section aria-label="Analysis types">
          <h3 className="mb-2 text-xs font-semibold text-zinc-600">Analysis type</h3>
          <div className="divide-y rounded-2xl border border-zinc-200">
            {ANALYSIS_OPTIONS.filter(o => o.id !== "custom").map(o => <button type="button" key={o.id}
              disabled={saving} aria-pressed={parsed.id === o.id}
              onClick={() => setMode(parsed.id === o.id ? mode : o.id === parseMode(clip.mode).id ? clip.mode : o.id)}
              className="flex min-h-11 w-full items-center justify-between px-4 text-left text-sm font-medium hover:bg-zinc-50">
              {o.label}{parsed.id === o.id && <Check className="size-4" />}
            </button>)}
          </div>
        </section>
        <section aria-label="Weight">
          <h3 className="mb-2 text-xs font-semibold text-zinc-600">Weight</h3>
          <div className="flex items-center gap-3">
            <div className="flex h-12 flex-1 items-center rounded-2xl border border-zinc-200">
              <button type="button" aria-label={`Remove 5 ${unit}`} disabled={saving || weight <= 0}
                onClick={() => changeWeight(stepWeight(weight, -1))}
                className="flex h-full w-12 items-center justify-center rounded-l-2xl text-zinc-700 hover:bg-zinc-50 disabled:text-zinc-300">
                <Minus className="size-5" />
              </button>
              <label className="flex flex-1 items-baseline justify-center gap-1 border-x border-zinc-200 py-2.5">
                <input aria-label={`Weight in ${unit === "lb" ? "pounds" : "kilograms"}`} inputMode="decimal" disabled={saving}
                  value={weightText ?? String(weight)}
                  onFocus={e => e.currentTarget.select()}
                  onChange={e => {
                    const text = e.target.value.replace(/[^\d.]/g, "");
                    setWeightText(text);
                    const n = parseFloat(text);
                    touched.current = true;
                    lookup.current++;
                    setSource({ kind: "edited" });
                    setWeight(Number.isFinite(n) ? Math.min(WEIGHT_MAX, Math.max(0, n)) : 0);
                  }}
                  onBlur={() => setWeightText(null)}
                  className="w-16 bg-transparent text-right text-lg font-semibold tabular-nums outline-none" />
                <span className="text-sm text-zinc-500">{unit}</span>
              </label>
              <button type="button" aria-label={`Add 5 ${unit}`} disabled={saving || weight >= WEIGHT_MAX}
                onClick={() => changeWeight(stepWeight(weight, 1))}
                className="flex h-full w-12 items-center justify-center rounded-r-2xl text-zinc-700 hover:bg-zinc-50 disabled:text-zinc-300">
                <Plus className="size-5" />
              </button>
            </div>
          </div>
          <p className="mt-1.5 min-h-4 px-1 text-xs text-zinc-500">{hint}</p>
        </section>
        <button type="button" disabled={saving} onClick={() => void save()}
          className="h-12 w-full rounded-2xl bg-zinc-900 text-[15px] font-semibold text-white disabled:opacity-40">
          Save
        </button>
      </div>
    </DrawerContent>
  </Drawer>;
}
