import { useRef, useState } from "react";
import { ChevronRight, Loader2, Send } from "lucide-react";
import { useAuth } from "../lib/auth";
import { sendDiagnostics } from "../lib/diagnostics";
import { supabase } from "../lib/supabase";
import { Button } from "./ui/button";

function useErrorReport() {
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "failed">("idle");
  const [reportId, setReportId] = useState<string>();
  const sending = useRef(false);

  async function send() {
    if (sending.current) return;
    sending.current = true;
    setStatus("sending");
    try {
      setReportId(await sendDiagnostics());
      setStatus("sent");
    } catch {
      setStatus("failed");
    } finally {
      sending.current = false;
    }
  }

  return { status, reportId, send };
}

export function ErrorReport() {
  const auth = useAuth();
  const { status, reportId, send } = useErrorReport();

  if (!supabase) return <p className="text-sm">Connect Supabase to send error reports.</p>;
  if (auth.status === "loading") return null;
  if (auth.status === "signed-out") return <p className="text-sm">Sign in to send an error report.</p>;

  return (
    <div className="flex min-w-0 flex-col items-start gap-2 text-left text-sm">
      {status === "sent" ? (
        <p role="status">
          Report sent. Share this ID when asking for help.
          <code className="mt-1 block select-all break-all">{reportId}</code>
        </p>
      ) : (
        <Button
          type="button"
          variant="outline"
          disabled={status === "sending"}
          onClick={send}
          className="rounded-xl bg-white text-foreground"
        >
          <Send className="size-4" />
          {status === "sending" ? "Sending report…" : "Send error report"}
        </Button>
      )}
      {status === "failed" && (
        <p role="alert">Couldn't send the report. Your diagnostics are still in this browser. Try again.</p>
      )}
    </div>
  );
}

/** Settings row version: tap to send, the report ID shows in place. */
export function ErrorReportRow() {
  const auth = useAuth();
  const { status, reportId, send } = useErrorReport();
  if (!supabase || auth.status !== "signed-in") return null;

  if (status === "sent") {
    return (
      <div role="status" className="flex min-h-14 items-center gap-3 py-2.5 pl-3.5 pr-3">
        <Send className="size-[18px] shrink-0 text-zinc-700" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-[15px]">Report sent</span>
          <span className="text-xs text-muted-foreground">
            Share this ID when asking for help:{" "}
            <code className="select-all break-all text-foreground">{reportId}</code>
          </span>
        </span>
      </div>
    );
  }

  return (
    <button
      type="button"
      disabled={status === "sending"}
      onClick={send}
      className="flex min-h-14 w-full items-center gap-3 py-2.5 pl-3.5 pr-3 text-left hover:bg-zinc-50 disabled:opacity-70"
    >
      <Send className="size-[18px] shrink-0 text-zinc-700" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[15px]">
          {status === "sending" ? "Sending report…" : "Send error report"}
        </span>
        <span className={status === "failed" ? "text-xs text-red-700" : "text-xs text-muted-foreground"}>
          {status === "failed"
            ? "Couldn't send. Tap to try again."
            : "Sends your last 300 app events"}
        </span>
      </span>
      {status === "sending" ? (
        <Loader2 className="size-4 animate-spin text-zinc-500" />
      ) : (
        <ChevronRight className="size-4 text-zinc-500" />
      )}
    </button>
  );
}
