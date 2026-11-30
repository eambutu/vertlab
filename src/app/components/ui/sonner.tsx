"use client";

import { useEffect } from "react";
import { useTheme } from "next-themes";
import { Toaster as Sonner, ToasterProps } from "sonner";

// Toasts close on their own after a few seconds, and can be closed sooner by
// tapping them, tapping the X, or swiping them away.
const DURATION_MS = 3000;

// Sonner pauses a toast's timer while the pointer is over it. On touch screens
// a tap leaves the browser thinking the pointer is still there, which froze
// toasts on screen. Tapping a toast now closes it instead, via its X button.
function useTapToDismiss() {
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest("button, a")) return; // the X itself, or an action
      const toast = target.closest("[data-sonner-toast]");
      const close = toast?.querySelector<HTMLButtonElement>("[data-close-button]");
      close?.click();
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);
}

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme();
  useTapToDismiss();

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      className="toaster group"
      duration={DURATION_MS}
      closeButton
      swipeDirections={["top", "left", "right"]}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
        } as React.CSSProperties
      }
      toastOptions={{ className: "vl-toast" }}
      {...props}
    />
  );
};

export { Toaster };
