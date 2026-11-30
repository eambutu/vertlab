import { Link } from "react-router";
import { Plus, Settings } from "lucide-react";
import { buttonVariants } from "../ui/button";
import { cn } from "../ui/utils";
import { Page } from "../library/parts";
import { TeamFeed } from "./team-feed";

/** A coach's home: the team showcase, and a way to add clips. */
export function CoachHome() {
  return (
    <Page>
      <header className="flex items-start justify-between pb-4 pt-5">
        <div>
          <p className="px-0.5 text-[11px] font-medium uppercase tracking-[0.24em] text-muted-foreground">
            VertLab · Coach
          </p>
          <h1 className="mt-1 text-[2.1rem] font-semibold leading-none tracking-tight">Showcase</h1>
        </div>
        <Link
          to="/settings"
          aria-label="Settings"
          className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "-mr-2 size-11 rounded-full text-zinc-700")}
        >
          <Settings className="size-[21px]" />
        </Link>
      </header>

      <Link
        to="/library"
        className="mb-4 flex items-center gap-3 rounded-2xl border-[1.5px] border-dashed border-black/15 bg-white/50 p-3 hover:bg-white"
      >
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-zinc-950 text-white">
          <Plus className="size-5" />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="text-[15px] font-semibold">Upload a clip</span>
          <span className="text-xs text-muted-foreground">
            Analyze it in your library, then use Add to showcase
          </span>
        </span>
      </Link>

      <TeamFeed intro="coach" />
    </Page>
  );
}
