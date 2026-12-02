import { useState } from "react";
import { useNavigate } from "react-router";
import { Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { store, useOnline } from "../../lib/store";
import { SupabaseClipStore } from "../../lib/store/supabase-store";

/** Settings row that permanently deletes the account and all its clips. */
export function DeleteAccountRow() {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const online = useOnline();
  const navigate = useNavigate();
  if (!(store instanceof SupabaseClipStore)) return null;
  const cloud = store;

  return (
    <>
      <button
        type="button"
        onClick={() => { setTyped(""); setOpen(true); }}
        className="flex min-h-14 w-full items-center justify-center gap-2 text-[15px] font-medium text-red-700 hover:bg-red-50"
      >
        <Trash2 className="size-[18px]" />
        Delete account
      </button>
      <AlertDialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <AlertDialogContent className="max-w-sm rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete your account?</AlertDialogTitle>
            <AlertDialogDescription>
              Every clip, video, result and share link is deleted, and you leave
              your team. This can't be undone. Type <strong>delete</strong> to confirm.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Input
            aria-label="Type delete to confirm"
            value={typed}
            autoComplete="off"
            onChange={(e) => setTyped(e.target.value)}
            className="h-11 rounded-xl border-black/15"
          />
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={busy || !online || typed.trim().toLowerCase() !== "delete"}
              onClick={async () => {
                setBusy(true);
                try {
                  await cloud.deleteAccount();
                  setOpen(false);
                  toast.success("Your account was deleted");
                  navigate("/", { replace: true });
                } catch {
                  toast.error("Couldn't delete your account", { description: "Check your connection and try again." });
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy && <Loader2 className="size-4 animate-spin" />} Delete account
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
