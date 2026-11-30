import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Link2Off, Loader2, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "../ui/button";
import { HeroShell } from "../home";
import { useAuth } from "../../lib/auth";
import { acceptInvite, inviteInfo, useProfile } from "../../lib/team";
import type { InviteInfo } from "../../lib/team";
import { SignInPage } from "../auth/sign-in-page";

const CARD =
  "w-full min-w-0 rounded-[1.75rem] border border-black/8 bg-white/80 p-5 shadow-[0_20px_50px_-28px_rgba(24,24,27,0.45)] backdrop-blur-sm";

function InviteBanner({ info }: { info: InviteInfo }) {
  return (
    <div className="mb-3 flex w-full items-center gap-3 rounded-2xl border border-black/8 bg-white px-3.5 py-3 text-left">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-zinc-950 text-white">
        <Users className="size-4" />
      </span>
      <p className="text-[13.5px] leading-snug">
        <span className="font-semibold">{info.inviter}</span> invited you to VertLab
        {info.role === "coach" ? " as a coach" : ""}. You'll see the team showcase and
        can add clips to it.
      </p>
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <HeroShell><div className={CARD}>{children}</div></HeroShell>;
}

/** /join/:token: the invite link a team member sends. */
export function JoinPage() {
  const { token = "" } = useParams();
  const auth = useAuth();
  const profile = useProfile();
  const navigate = useNavigate();
  const [info, setInfo] = useState<InviteInfo | null | undefined>(undefined);
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    let alive = true;
    inviteInfo(token).then(
      (i) => { if (alive) setInfo(i ?? null); },
      () => { if (alive) setInfo(null); },
    );
    return () => { alive = false; };
  }, [token]);

  // Signing in from this page joins straight away; members go home.
  useEffect(() => {
    if (auth.status === "signed-in" && profile?.member) navigate("/", { replace: true });
  }, [auth.status, profile?.member, navigate]);

  if (info === undefined || auth.status === "loading") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f4f3ef] text-muted-foreground">
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  }

  const usable = info?.valid;

  if (auth.status === "signed-out") {
    if (!usable) return <Unavailable />;
    return <SignInPage invite={{ token, role: info.role }} banner={<InviteBanner info={info} />} />;
  }

  if (profile?.member) {
    return (
      <Centered>
        <h2 className="text-lg font-semibold">You're on the team</h2>
        <p className="mt-1.5 text-sm text-muted-foreground">
          You can see the team showcase and add your own clips to it.
        </p>
        <Button asChild className="mt-4 h-11 w-full rounded-xl">
          <Link to="/" replace>Open VertLab</Link>
        </Button>
      </Centered>
    );
  }

  if (!usable) return <Unavailable />;

  return (
    <HeroShell>
      <InviteBanner info={info} />
      <div className={CARD}>
        <p className="text-sm text-muted-foreground">
          You're signed in{auth.status === "signed-in" && auth.email ? <> as <span className="font-medium text-foreground">{auth.email}</span></> : null}.
        </p>
        <Button
          className="mt-4 h-11 w-full rounded-xl"
          disabled={joining || profile === undefined}
          onClick={async () => {
            setJoining(true);
            try {
              if (await acceptInvite(token)) {
                toast.success("You joined the team");
                navigate("/", { replace: true });
              } else {
                toast.error("This invite was already used or stopped");
                setInfo({ ...info, valid: false });
              }
            } catch (e) {
              toast.error("Couldn't join", { description: e instanceof Error ? e.message : "Try again." });
            } finally {
              setJoining(false);
            }
          }}
        >
          {joining && <Loader2 className="size-4 animate-spin" />}
          Join {info.role === "coach" ? "as a coach" : "the team"}
        </Button>
      </div>
    </HeroShell>
  );
}

function Unavailable() {
  return (
    <Centered>
      <div className="flex flex-col items-center gap-3 py-2 text-center">
        <div className="flex size-12 items-center justify-center rounded-full bg-zinc-100 text-zinc-700">
          <Link2Off className="size-5" />
        </div>
        <h2 className="text-lg font-semibold">This invite isn't available</h2>
        <p className="text-sm text-muted-foreground">
          It was already used, or the person who sent it stopped it. Ask them
          for a new link.
        </p>
        <Button asChild variant="outline" className="mt-2 h-11 w-full rounded-xl bg-white">
          <Link to="/">Open VertLab</Link>
        </Button>
      </div>
    </Centered>
  );
}
