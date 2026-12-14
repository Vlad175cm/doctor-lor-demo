"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";

type AccessibilityContextValue = {
  open: boolean;
  /** Element that should receive focus when the panel closes. */
  trigger: HTMLElement | null;
  openPanel: (trigger?: HTMLElement | null) => void;
  closePanel: () => void;
};

const AccessibilityContext = createContext<AccessibilityContextValue | null>(null);

export function AccessibilityProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [trigger, setTrigger] = useState<HTMLElement | null>(null);
  const value = useMemo(
    () => ({
      open,
      trigger,
      openPanel: (element?: HTMLElement | null) => {
        // An explicit trigger is required when the opener hides itself (mobile menu).
        const target =
          element ??
          (typeof document !== "undefined" && document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null);
        setTrigger(target);
        setOpen(true);
      },
      closePanel: () => setOpen(false),
    }),
    [open, trigger],
  );

  return <AccessibilityContext.Provider value={value}>{children}</AccessibilityContext.Provider>;
}

export function useAccessibility() {
  const context = useContext(AccessibilityContext);
  if (!context) {
    throw new Error("useAccessibility must be used inside AccessibilityProvider");
  }
  return context;
}
