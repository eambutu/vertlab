import { Loader2 } from "lucide-react";
import { cachedRole, useProfile } from "../../lib/team";
import { Library } from "../library/library";
import { CoachHome } from "./coach-home";

/** "/": a coach lands on the team showcase, everyone else on their library. */
export function HomeRoute() {
  const profile = useProfile();
  if (profile === undefined) {
    // Only hold the screen for someone who was a coach last time on this device.
    if (cachedRole() !== "coach") return <Library />;
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f4f3ef] text-muted-foreground">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  }
  return profile?.role === "coach" && profile.member ? <CoachHome /> : <Library />;
}
