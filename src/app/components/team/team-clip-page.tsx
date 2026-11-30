import { useEffect, useState } from "react";
import { Link, Navigate, useParams } from "react-router";
import { Lock } from "lucide-react";
import { Button } from "../ui/button";
import { Skeleton } from "../ui/skeleton";
import { whenRecorded } from "../../lib/format";
import { nameOf, openTeamClip } from "../../lib/team";
import type { TeamClip } from "../../lib/team";
import { BackHeader, modeLabel, Page } from "../library/parts";
import { ClipViewer } from "../viewer/clip-viewer";

/** /team/:id: a teammate's showcase clip, read-only. */
export function TeamClipPage() {
  const { id = "" } = useParams();
  const [clip, setClip] = useState<TeamClip | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    setClip(undefined);
    openTeamClip(id).then(
      (c) => { if (alive) setClip(c ?? null); },
      () => { if (alive) setClip(null); },
    );
    return () => { alive = false; };
  }, [id]);

  if (clip === undefined) {
    return (
      <Page>
        <div className="space-y-3 pt-6">
          <Skeleton className="h-10 w-48 bg-black/5" />
          <Skeleton className="h-80 w-full rounded-2xl bg-black/5" />
        </div>
      </Page>
    );
  }
  if (clip?.mine) return <Navigate to={`/clip/${clip.id}`} replace />;
  if (!clip || !clip.videoUrl) {
    return (
      <Page className="flex min-h-screen flex-col items-center justify-center text-center">
        <div className="flex size-12 items-center justify-center rounded-full bg-white text-zinc-700 shadow-sm">
          <Lock className="size-5" />
        </div>
        <h1 className="mt-4 text-xl font-semibold">This clip isn't available</h1>
        <p className="mt-2 max-w-xs text-sm text-muted-foreground">
          It may have been removed from the showcase.
        </p>
        <Button asChild variant="outline" className="mt-6 rounded-xl bg-white">
          <Link to="/showcase">Back to showcase</Link>
        </Button>
      </Page>
    );
  }

  const who = clip.owner.role === "coach" ? `Coach ${nameOf(clip.owner).replace(/^coach\s+/i, "")}` : nameOf(clip.owner);
  return (
    <Page>
      <BackHeader to="/showcase" label="Back to showcase" title={modeLabel(clip)} />
      <p className="-mt-1 px-1 pb-3 text-[13px] text-muted-foreground">
        {who}
        {clip.showcaseKind === "reference" && clip.credit ? ` · jump by ${clip.credit}` : ""}
        {" · "}
        {whenRecorded(clip.createdAt)}
      </p>
      <ClipViewer clip={clip} />
    </Page>
  );
}
