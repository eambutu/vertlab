import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Bookmark, Check, Trophy } from "lucide-react";
import { toast } from "sonner";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "../ui/drawer";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { cn } from "../ui/utils";
import { whenRecorded } from "../../lib/format";
import { isCloudBacked, store, useOnline, useUnit } from "../../lib/store";
import type { Clip, ShowcaseKind } from "../../lib/store";
import { ClipThumb, Headline, modeLabel } from "../library/parts";

const SHEET = "mx-auto max-w-lg rounded-t-3xl border-0 bg-white px-5 pb-7";
export const CREDIT_MAX = 80;

const KINDS: { id: ShowcaseKind; title: string; detail: string; Icon: typeof Trophy }[] = [
  { id: "mine", title: "My jump", detail: "One of your best, to show off", Icon: Trophy },
  { id: "reference", title: "Someone else’s", detail: "Keep it as a reference to learn from", Icon: Bookmark },
];

/**
 * Adds a library clip to the showcase (as a copy), or edits a showcase clip's
 * details. Pass a library clip to add, a showcase clip to edit.
 */
export function ShowcaseDrawer({
  clip,
  open,
  onOpenChange,
  onRemovedOriginal,
}: {
  clip: Clip | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after the original was removed from the library. */
  onRemovedOriginal?: () => void;
}) {
  const unit = useUnit();
  const online = useOnline();
  const navigate = useNavigate();
  const editing = clip?.collection === "showcase";
  const [kind, setKind] = useState<ShowcaseKind>("mine");
  const [credit, setCredit] = useState("");
  const [removeOriginal, setRemoveOriginal] = useState(false);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);

  useEffect(() => {
    if (!open || !clip) return;
    setKind(clip.showcaseKind ?? "mine");
    setCredit(clip.credit ?? "");
    setRemoveOriginal(false);
    setSaving(false);
    busy.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, clip?.id]);

  const unavailable = !editing && clip && clip.videoStatus !== "ready"
    ? "Wait for the video to finish uploading."
    : !editing && isCloudBacked && !online ? "Connect to the internet to copy this clip." : undefined;

  function pickKind(next: ShowcaseKind) {
    setKind(next);
    // Someone else's jump usually doesn't belong in your training log.
    if (!editing) setRemoveOriginal(next === "reference");
  }

  async function save() {
    if (!clip || busy.current || unavailable) return;
    busy.current = true;
    setSaving(true);
    const who = kind === "reference" ? credit.trim() : "";
    try {
      if (editing) {
        await store.updateClip(clip.id, { showcaseKind: kind, credit: who });
        toast.success("Showcase updated");
        onOpenChange(false);
        return;
      }
      const copy = await store.copyToShowcase(clip.id, { kind, credit: who });
      let removed = false;
      if (removeOriginal) {
        try {
          await store.deleteClip(clip.id);
          removed = true;
        } catch {
          toast.error("Added to your showcase, but couldn't remove the original. Delete it from the library.");
        }
      }
      onOpenChange(false);
      toast.success(removed ? "Moved to your showcase" : "Added to your showcase", {
        description: removed ? "The original was removed from your library." : undefined,
        action: { label: "View", onClick: () => navigate(`/showcase#${copy.id}`) },
      });
      if (removed) onRemovedOriginal?.();
    } catch (error) {
      toast.error("Couldn't add this clip to your showcase", {
        description: error instanceof Error && error.message ? error.message : "Try again.",
      });
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return (
    <Drawer open={open} onOpenChange={(o) => { if (!busy.current) onOpenChange(o); }}>
      <DrawerContent className={SHEET}>
        {clip && (
          <div className="flex flex-col gap-4 pt-4">
            <DrawerHeader className="flex-row items-center gap-3 p-0 text-left">
              <ClipThumb clip={clip} />
              <div className="min-w-0 flex-1">
                <DrawerTitle className="text-lg">
                  {editing ? "Showcase details" : "Add to showcase"}
                </DrawerTitle>
                <DrawerDescription className="text-[13px]">
                  {modeLabel(clip)} · {whenRecorded(clip.createdAt)}
                </DrawerDescription>
              </div>
              <Headline clip={clip} unit={unit} className="text-xl" />
            </DrawerHeader>

            <div role="radiogroup" aria-label="Whose jump is this?" className="grid grid-cols-2 gap-2.5">
              {KINDS.map(({ id, title, detail, Icon }) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={kind === id}
                  onClick={() => pickKind(id)}
                  className={cn(
                    "relative flex flex-col items-start gap-1.5 rounded-2xl border-[1.5px] p-3.5 text-left transition-colors",
                    kind === id ? "border-zinc-900 bg-zinc-50" : "border-zinc-200 hover:border-zinc-300",
                  )}
                >
                  <span className={cn(
                    "flex size-9 items-center justify-center rounded-xl",
                    id === "mine" ? "bg-orange-100 text-orange-700" : "bg-sky-100 text-sky-700",
                  )}>
                    <Icon className="size-[18px]" />
                  </span>
                  <span className="text-[15px] font-semibold">{title}</span>
                  <span className="text-xs leading-snug text-muted-foreground">{detail}</span>
                  {kind === id && (
                    <Check className="absolute right-3 top-3 size-4 text-zinc-900" />
                  )}
                </button>
              ))}
            </div>

            {kind === "reference" && (
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-semibold text-zinc-600">Whose jump? (optional)</span>
                <input
                  value={credit}
                  maxLength={CREDIT_MAX}
                  placeholder="e.g. Coach Sam, @jumper"
                  onChange={(e) => setCredit(e.target.value)}
                  className="h-11 rounded-xl border border-zinc-200 px-3 text-[15px] outline-none focus:border-zinc-900"
                />
              </label>
            )}

            {!editing && (
              <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-zinc-50 p-3.5">
                <Checkbox
                  checked={removeOriginal}
                  onCheckedChange={(v) => setRemoveOriginal(v === true)}
                  className="mt-0.5 size-5 rounded-md bg-white"
                />
                <span className="flex flex-col gap-0.5">
                  <span className="text-sm font-medium">Remove the original from my library</span>
                  <span className="text-xs text-muted-foreground">
                    The showcase keeps its own copy of the video and result.
                  </span>
                </span>
              </label>
            )}

            {unavailable && <p className="text-sm text-muted-foreground">{unavailable}</p>}

            <Button
              className="h-12 rounded-[14px] text-[15px] font-semibold"
              disabled={saving || !!unavailable}
              onClick={save}
            >
              {saving ? "Saving…" : editing ? "Save" : removeOriginal ? "Move to showcase" : "Add to showcase"}
            </Button>
          </div>
        )}
      </DrawerContent>
    </Drawer>
  );
}

/** "Reference · Coach Sam" / "My jump" label for a showcase clip. */
export function showcaseLabel(clip: Pick<Clip, "showcaseKind" | "credit">) {
  if (clip.showcaseKind !== "reference") return "My jump";
  return clip.credit ? `Reference · ${clip.credit}` : "Reference";
}
