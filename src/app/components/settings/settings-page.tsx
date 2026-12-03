import { Link, useNavigate } from "react-router";
import type { ReactNode } from "react";
import { ChevronRight, Copy, Diff, Dumbbell, HardDrive, Link2, Link2Off, LogOut, Ruler } from "lucide-react";
import { signOut, useAuth } from "../../lib/auth";
import { toast } from "sonner";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { Button } from "../ui/button";
import { ErrorReportRow } from "../error-report";
import { Switch } from "../ui/switch";
import { SuggestKeyframesSetting } from "../../features/keyframe-suggest/flag";
import {
  BackHeader,
  ClipThumb,
  ListCard,
  Page,
  SectionLabel,
  modeLabel,
} from "../library/parts";
import { copyLink } from "../share/link-field";
import { dayShort, fileSize, plural, sharedWhen, whenRecorded } from "../../lib/format";
import { formatHeadline } from "../../lib/metrics";
import type { HeightUnit } from "../../lib/metrics";
import {
  displayUrl,
  setShowErrors,
  setUnit,
  setWeightUnit,
  shareUrl,
  store,
  useClips,
  usePendingStorageUsage,
  useShares,
  useShowErrors,
  useStorageUsage,
  useUnit,
  useWeightUnit,
} from "../../lib/store";
import type { Clip, Share, WeightUnit } from "../../lib/store";
import { ProfileCard } from "../team/team-settings";
import { DeleteAccountRow } from "./delete-account";
import { FilmingGuide } from "../filming-guide";

function Row({ icon, label, children }: { icon: ReactNode; label: string; children?: ReactNode }) {
  return (
    <div className="flex min-h-14 items-center gap-3 pl-3.5 pr-3">
      {icon}
      <span className="flex-1 text-[15px]">{label}</span>
      {children}
    </div>
  );
}

function UnitToggle({ label, value, onChange, options }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: [value: string, label: string, name: string][];
}) {
  return (
    <ToggleGroup
      type="single"
      aria-label={label}
      value={value}
      onValueChange={(v) => v && onChange(v)}
      className="grid w-24 grid-cols-2 gap-0.5 rounded-[9px] bg-black/[0.07] p-[3px]"
    >
      {options.map(([v, text, name]) => (
        <ToggleGroupItem
          key={v}
          value={v}
          aria-label={name}
          className="h-7 min-w-0 rounded-[7px]! px-0 text-[13px] font-semibold text-zinc-600 hover:bg-transparent data-[state=on]:bg-white data-[state=on]:text-foreground data-[state=on]:shadow-sm"
        >
          {text}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

const iconClass = "size-[18px] shrink-0 text-zinc-700";

export function SettingsPage() {
  const shares = useShares();
  const usage = useStorageUsage();
  const pendingUsage = usePendingStorageUsage();
  const unit = useUnit();
  const weightUnit = useWeightUnit();
  const showErrors = useShowErrors();
  const auth = useAuth();
  const navigate = useNavigate();
  const signedInAccount = auth.status === "signed-in" && !!auth.email;

  return (
    <Page>
      <BackHeader to="/" label="Back to library" title="Settings" />
      <div className="flex flex-col gap-[18px] pt-2">
        <ProfileCard />

        <section className="flex flex-col gap-1.5">
          <SectionLabel>Preferences</SectionLabel>
          <ListCard>
            <Row icon={<Ruler className={iconClass} />} label="Height units">
              <UnitToggle
                label="Height units"
                value={unit}
                onChange={(v) => setUnit(v as HeightUnit)}
                options={[
                  ["in", "in", "Inches"],
                  ["cm", "cm", "Centimeters"],
                ]}
              />
            </Row>
            <Row icon={<Dumbbell className={iconClass} />} label="Weight units">
              <UnitToggle
                label="Weight units"
                value={weightUnit}
                onChange={(v) => setWeightUnit(v as WeightUnit)}
                options={[
                  ["lb", "lb", "Pounds"],
                  ["kg", "kg", "Kilograms"],
                ]}
              />
            </Row>
            <label
              htmlFor="show-errors"
              className="flex min-h-14 cursor-pointer items-center gap-3 py-2.5 pl-3.5 pr-3"
            >
              <Diff className={iconClass} />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-[15px]">Show error ranges</span>
                <span className="text-xs text-muted-foreground">
                  Adds ± based on the video's frame rate
                </span>
              </span>
              <Switch
                id="show-errors"
                checked={showErrors}
                onCheckedChange={setShowErrors}
              />
            </label>
          </ListCard>
        </section>

        <section className="flex flex-col gap-1.5">
          <SectionLabel>Your data</SectionLabel>
          <ListCard>
            <Link to="/settings/shared" className="block hover:bg-zinc-50">
              <Row icon={<Link2 className={iconClass} />} label="Shared links">
                <span className="text-[13px] text-muted-foreground">
                  {shares ? `${shares.length} live` : ""}
                </span>
                <ChevronRight className="size-4 text-zinc-500" />
              </Row>
            </Link>
            <Row icon={<HardDrive className={iconClass} />} label="Storage">
              <span className="text-[13px] text-muted-foreground tabular-nums">
                {usage === undefined
                  ? "…"
                  : usage
                    ? usage.quota
                      ? `${fileSize(usage.bytes)} of ${fileSize(usage.quota)} · ${plural(usage.videos, "video")}`
                      : `${fileSize(usage.bytes)} · ${plural(usage.videos, "video")}`
                    : "—"}
              </span>
            </Row>
          </ListCard>
          {!!pendingUsage?.videos && (
            <p className="px-1 text-xs text-muted-foreground">
              {fileSize(pendingUsage.bytes)} on this device for {plural(pendingUsage.videos, "video")}.
              Vertlab frees this space after syncing or deleting the clips.
            </p>
          )}
        </section>

        <section className="flex flex-col gap-1.5">
          <SectionLabel>
            Labs
            <span className="ml-2 rounded-full bg-violet-100 px-[7px] py-0.5 align-[1px] text-[10.5px] font-semibold normal-case tracking-[0.02em] text-violet-700">
              Experimental
            </span>
          </SectionLabel>
          <ListCard>
            <SuggestKeyframesSetting />
          </ListCard>
        </section>

        <section className="flex flex-col gap-1.5">
          <SectionLabel>Help</SectionLabel>
          <FilmingGuide />
          {signedInAccount && (
            <ListCard>
              <ErrorReportRow />
            </ListCard>
          )}
        </section>

        {signedInAccount && (
          <ListCard>
            <button
              type="button"
              onClick={async () => {
                await signOut();
                navigate("/");
              }}
              className="flex min-h-14 w-full items-center justify-center gap-2 text-[15px] font-medium text-red-700 hover:bg-red-50"
            >
              <LogOut className="size-[18px]" />
              Sign out
            </button>
          </ListCard>
        )}

        {signedInAccount && (
          <ListCard>
            <DeleteAccountRow />
          </ListCard>
        )}
      </div>
    </Page>
  );
}

function shareTitle(share: Share, clips: Map<string, Clip>, unit: HeightUnit) {
  if (share.kind === "day") return share.day ? dayShort(share.day) : "Day";
  const c = clips.get(share.clipIds[0]);
  if (!c) return "Jump";
  if (!c.summary) return modeLabel(c);
  const h = formatHeadline(c.summary, unit);
  return `${modeLabel(c)} · ${h.value}${h.unit === "RSI" ? "" : ` ${h.unit}`}`;
}

function shareMeta(share: Share, clips: Map<string, Clip>) {
  if (share.kind === "day") {
    const total = [...clips.values()].filter((c) => c.day === share.day).length;
    const n = share.clipIds.length;
    const count = n === total ? plural(n, "jump") : `${n} of ${total} jumps`;
    return `${count} · ${sharedWhen(share.createdAt)}`;
  }
  const c = clips.get(share.clipIds[0]);
  return c ? whenRecorded(c.createdAt) : "";
}

export function SharedLinksPage() {
  const shares = useShares();
  const clipList = useClips();
  const unit = useUnit();
  const clips = new Map((clipList ?? []).map((c) => [c.id, c]));

  const groups = [
    { name: "Days", items: (shares ?? []).filter((s) => s.kind === "day") },
    { name: "Single jumps", items: (shares ?? []).filter((s) => s.kind === "clip") },
  ].filter((g) => g.items.length);

  return (
    <Page>
      <BackHeader to="/settings" label="Back to settings" title="Shared links" />
      <p className="px-1 pb-3.5 text-[13px] text-muted-foreground">
        Day links open the selected session and let viewers browse your other shared days.
      </p>

      {shares && groups.length === 0 && (
        <div className="rounded-2xl border border-dashed border-black/15 p-8 text-center text-sm text-muted-foreground">
          Nothing is shared. Use Share… on a jump or a day in your library.
        </div>
      )}

      <div className="flex flex-col gap-4">
        {groups.map((g) => (
          <section key={g.name} className="flex flex-col gap-1.5">
            <SectionLabel>{g.name}</SectionLabel>
            <ListCard>
              {g.items.map((s) => {
                const first = clips.get(s.clipIds[0]);
                const url = shareUrl(s);
                return (
                  <div key={s.id} className="flex items-center gap-3 py-2.5 pl-3 pr-1.5">
                    <ClipThumb
                      clip={first ?? {}}
                      stacked={s.kind === "day"}
                      className="h-14 w-11"
                    />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate text-sm font-medium">
                        {shareTitle(s, clips, unit)}
                      </span>
                      <span className="truncate text-xs text-muted-foreground">
                        {shareMeta(s, clips)}
                      </span>
                      <span className="truncate font-mono text-[11px] text-muted-foreground">
                        {displayUrl(url)}
                      </span>
                    </span>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="Copy link"
                      className="size-11 rounded-full"
                      onClick={() => copyLink(url)}
                    >
                      <Copy className="size-[17px]" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="Stop sharing"
                      className="size-11 rounded-full text-red-700 hover:bg-red-50 hover:text-red-800"
                      onClick={async () => {
                        await store.stopSharing(s.id);
                        toast("Link stopped");
                      }}
                    >
                      <Link2Off className="size-[17px]" />
                    </Button>
                  </div>
                );
              })}
            </ListCard>
          </section>
        ))}
      </div>
    </Page>
  );
}
