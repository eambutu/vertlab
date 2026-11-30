import { useEffect, useState } from "react";
import { useLocation, useSearchParams } from "react-router";
import { Bookmark, MoreHorizontal, Pencil, Share, Trash2, Trophy } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { buttonVariants } from "../ui/button";
import { Skeleton } from "../ui/skeleton";
import { cn } from "../ui/utils";
import { plural } from "../../lib/format";
import { useShowcase, useUnit } from "../../lib/store";
import type { Clip } from "../../lib/store";
import { BackHeader, ClipRowLink, ListCard, Page, SectionLabel } from "../library/parts";
import { ShareClipDrawer } from "../share/share-drawers";
import { DeleteClipDialog } from "../library/delete-clip-dialog";
import { ShowcaseDrawer } from "./showcase-drawer";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { useProfile } from "../../lib/team";
import { TeamFeed } from "../team/team-feed";

const ICON_BTN = cn(
  buttonVariants({ variant: "ghost", size: "icon" }),
  "size-11 rounded-full text-zinc-700 data-[state=open]:bg-zinc-200",
);

const SECTIONS = [
  { kind: "mine", label: "My jumps", Icon: Trophy },
  { kind: "reference", label: "References", Icon: Bookmark },
] as const;

export function ShowcaseBadge({ clip }: { clip: Clip }) {
  const reference = clip.showcaseKind === "reference";
  return (
    <span className={cn(
      "inline-flex w-fit max-w-full items-center gap-1 rounded-full px-1.5 py-px text-[11px] font-medium",
      reference ? "bg-sky-50 text-sky-800" : "bg-orange-50 text-orange-800",
    )}>
      {reference ? <Bookmark className="size-3 shrink-0" /> : <Trophy className="size-3 shrink-0" />}
      <span className="truncate">{reference ? clip.credit || "Reference" : "My jump"}</span>
    </span>
  );
}

function ShowcaseRow({ clip, onEdit, onShare, onDelete }: {
  clip: Clip;
  onEdit: () => void;
  onShare: () => void;
  onDelete: () => void;
}) {
  const unit = useUnit();
  return (
    <div id={clip.id} className="flex items-center gap-1.5 pr-1.5 has-[[data-state=open]]:bg-zinc-50 target:bg-amber-50">
      <ClipRowLink clip={clip} unit={unit} to={`/clip/${clip.id}`} badge={clip.showcaseKind === "reference" && clip.credit ? <ShowcaseBadge clip={clip} /> : undefined} />
      <DropdownMenu>
        <DropdownMenuTrigger aria-label="More actions" className={ICON_BTN}>
          <MoreHorizontal className="size-[18px]" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48 rounded-xl p-1.5">
          <DropdownMenuItem className="h-11 rounded-lg px-2.5 text-sm font-medium" onSelect={onEdit}>
            <Pencil className="size-[17px]" /> Edit details…
          </DropdownMenuItem>
          <DropdownMenuItem className="h-11 rounded-lg px-2.5 text-sm font-medium" onSelect={onShare}>
            <Share className="size-[17px]" /> Share…
          </DropdownMenuItem>
          <DropdownMenuSeparator className="mx-1.5" />
          <DropdownMenuItem
            variant="destructive"
            className="h-11 rounded-lg px-2.5 text-sm font-medium"
            onSelect={onDelete}
          >
            <Trash2 className="size-[17px]" /> Remove from showcase
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** /showcase — your best jumps and the references you keep. */
export function ShowcasePage() {
  const clips = useShowcase();
  const { hash } = useLocation();
  const [editing, setEditing] = useState<Clip | null>(null);
  const [sharing, setSharing] = useState<Clip | null>(null);
  const [deleting, setDeleting] = useState<Clip | null>(null);
  const profile = useProfile();
  const [params, setParams] = useSearchParams();
  const team = !!profile?.member;
  const tab = team && params.get("tab") !== "mine" ? "everyone" : "mine";

  // "View" on the added toast links here with the new clip's id.
  useEffect(() => {
    if (!clips || !hash) return;
    document.getElementById(hash.slice(1))?.scrollIntoView({ block: "center" });
  }, [clips, hash]);

  return (
    <Page>
      <BackHeader
        to={profile?.role === "coach" ? "/library" : "/"}
        label="Back to library"
        title="Showcase"
      />
      {team && (
        <ToggleGroup
          type="single"
          aria-label="Whose showcase"
          value={tab}
          onValueChange={(v) => v && setParams(v === "mine" ? { tab: "mine" } : {}, { replace: true })}
          className="mb-3 grid w-full grid-cols-2 gap-1 rounded-xl bg-black/[0.07] p-1"
        >
          {([["everyone", "Everyone"], ["mine", "Mine"]] as const).map(([value, label]) => (
            <ToggleGroupItem
              key={value}
              value={value}
              className="h-9 rounded-[9px]! text-[13px] font-semibold text-zinc-600 hover:bg-transparent data-[state=on]:bg-white data-[state=on]:text-foreground data-[state=on]:shadow-sm"
            >
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}
      {tab === "everyone" ? <TeamFeed intro={profile?.role === "coach" ? "coach" : "athlete"} /> : <>
      <p className="px-1 pb-3.5 text-[13px] text-muted-foreground">
        Your best jumps and the ones you study. These are copies, so they stay
        here even if you delete the original from your library.
        {team && " Your teammates and coach can see them in Everyone."}
      </p>

      {clips === undefined && (
        <div className="space-y-3">
          <Skeleton className="h-5 w-24 bg-black/5" />
          <Skeleton className="h-40 w-full rounded-2xl bg-black/5" />
        </div>
      )}

      {clips?.length === 0 && (
        <div className="rounded-2xl border border-dashed border-black/15 p-8 text-center text-sm text-muted-foreground">
          Nothing here yet. Use <span className="font-medium text-foreground">Add to showcase…</span> on
          an analyzed jump in your library.
        </div>
      )}

      <div className="flex flex-col gap-4">
        {clips && SECTIONS.map(({ kind, label, Icon }) => {
          const items = clips.filter((c) => (c.showcaseKind ?? "mine") === kind);
          if (!items.length) return null;
          return (
            <section key={kind} className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between pr-1">
                <SectionLabel>
                  <span className="inline-flex items-center gap-1.5"><Icon className="size-3.5" />{label}</span>
                </SectionLabel>
                <span className="text-xs text-muted-foreground">{plural(items.length, "jump")}</span>
              </div>
              <ListCard>
                {items.map((c) => (
                  <ShowcaseRow
                    key={c.id}
                    clip={c}
                    onEdit={() => setEditing(c)}
                    onShare={() => setSharing(c)}
                    onDelete={() => setDeleting(c)}
                  />
                ))}
              </ListCard>
            </section>
          );
        })}
      </div>
      </>}

      <ShowcaseDrawer
        clip={clips?.find((c) => c.id === editing?.id) ?? editing}
        open={!!editing}
        onOpenChange={(o) => !o && setEditing(null)}
      />
      <ShareClipDrawer
        clip={clips?.find((c) => c.id === sharing?.id) ?? null}
        open={!!sharing}
        onOpenChange={(o) => !o && setSharing(null)}
      />
      <DeleteClipDialog clip={deleting} onOpenChange={(o) => !o && setDeleting(null)} />
    </Page>
  );
}
