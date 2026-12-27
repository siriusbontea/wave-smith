/**
 * components/theme/look-runtime.tsx — keeps the page on the stored look.
 *
 * The script in <head> has already drawn it. This reads the choice into the
 * store once the page is live, and again when another tab changes it.
 */
"use client";

import { useEffect } from "react";
import { STORAGE_KEY } from "@/lib/theme/css";
import { useLook } from "@/lib/theme/store";

export function LookRuntime() {
  const hydrate = useLook((s) => s.hydrate);
  useEffect(() => {
    hydrate();
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY || event.key === null) hydrate();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [hydrate]);
  return null;
}
