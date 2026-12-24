/**
 * components/theme/look-runtime.tsx — client glue for the look system.
 *
 * Mounted once in the root layout. It
 *   1. restores the browser's stored look into the store after hydration
 *      (the inline boot script already re-applied its CSS before paint);
 *   2. offers the Look & Feel lab: a tab on the right edge, Ctrl/⌘+Shift+L,
 *      or ?lab=1 in the address bar. The lab is on by default in development
 *      builds and opt-in elsewhere (Settings → Appearance), so a finished
 *      install never shows a design tool nobody asked for;
 *   3. tells the page when the lab is docked, so the app can make room.
 *
 * The panel code is loaded on demand — it adds nothing to a normal page load.
 */
"use client";

import { Paintbrush } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect } from "react";
import { useLook } from "@/lib/theme/store";

const LookLab = dynamic(() => import("./look-lab").then((m) => m.LookLab), { ssr: false });

export function LookRuntime() {
  const hydrate = useLook((s) => s.hydrate);
  const labEnabled = useLook((s) => s.labEnabled);
  const labOpen = useLook((s) => s.labOpen);
  const setLabOpen = useLook((s) => s.setLabOpen);

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  useEffect(() => {
    if (!labEnabled) return;
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "l") {
        e.preventDefault();
        setLabOpen(!useLook.getState().labOpen);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [labEnabled, setLabOpen]);

  useEffect(() => {
    document.documentElement.setAttribute("data-ws-lab", labEnabled && labOpen ? "open" : "closed");
  }, [labEnabled, labOpen]);

  if (!labEnabled) return null;
  if (labOpen) return <LookLab />;
  return (
    <button
      type="button"
      className="ws-lab-tab"
      data-testid="look-lab-tab"
      title="Open the Look & Feel lab (Ctrl/⌘ + Shift + L)"
      onClick={() => setLabOpen(true)}
    >
      <Paintbrush aria-hidden="true" />
      Look &amp; Feel
    </button>
  );
}
