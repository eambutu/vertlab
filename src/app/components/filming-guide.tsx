import { Camera, Footprints, Gauge, MousePointerClick, Ruler, Scissors, Sun } from "lucide-react";
import type { ReactNode } from "react";

const STEPS: [ReactNode, string, string][] = [
  [<Camera key="c" className="size-4" />, "Add a video", "Record a jump or pick one from your camera roll."],
  [<MousePointerClick key="m" className="size-4" />, "Mark the frames", "Step through the video to the takeoff and landing frames."],
  [<Gauge key="g" className="size-4" />, "Get your numbers", "Jump height, contact time and RSI from the flight time."],
];

const TIPS: [ReactNode, string][] = [
  [<Gauge key="g" className="size-4" />, "Use the highest frame rate your phone has. 60 fps works, 120 or 240 fps slow-motion is more accurate."],
  [<Ruler key="r" className="size-4" />, "Keep the phone still, on a tripod or leaning on something, at about hip height."],
  [<Footprints key="f" className="size-4" />, "Film from the side, with feet and the floor in view for the whole jump."],
  [<Sun key="s" className="size-4" />, "Film in good light. Blurry frames make takeoff and landing hard to spot."],
  [<Scissors key="x" className="size-4" />, "Keep clips short: a second or two before takeoff and after landing is plenty."],
];

/** How Vertlab works and how to film a jump it can measure. */
export function FilmingGuide({ defaultOpen = false }: { defaultOpen?: boolean }) {
  return (
    <details
      open={defaultOpen}
      className="group w-full rounded-2xl border border-black/8 bg-white/80 text-left shadow-[0_18px_40px_-30px_rgba(24,24,27,0.5)] backdrop-blur"
    >
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between px-4 text-[15px] font-semibold [&::-webkit-details-marker]:hidden">
        How it works
        <span className="text-xs font-medium text-muted-foreground group-open:hidden">Show</span>
        <span className="hidden text-xs font-medium text-muted-foreground group-open:inline">Hide</span>
      </summary>
      <div className="flex flex-col gap-4 px-4 pb-4">
        <ol className="flex flex-col gap-2.5">
          {STEPS.map(([icon, title, body], i) => (
            <li key={title} className="flex gap-3">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-zinc-950 text-xs font-semibold text-white">
                {i + 1}
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="flex items-center gap-1.5 text-sm font-medium">{icon}{title}</span>
                <span className="text-[13px] leading-snug text-muted-foreground">{body}</span>
              </span>
            </li>
          ))}
        </ol>
        <div className="flex flex-col gap-2">
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            Filming tips
          </p>
          <ul className="flex flex-col gap-2">
            {TIPS.map(([icon, text]) => (
              <li key={text} className="flex gap-2.5 text-[13px] leading-snug text-zinc-700">
                <span className="mt-0.5 shrink-0 text-zinc-500">{icon}</span>
                {text}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </details>
  );
}
