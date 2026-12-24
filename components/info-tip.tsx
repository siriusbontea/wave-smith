/**
 * components/info-tip.tsx — the small "?" beside a control that explains it in
 * a sentence. Opens on hover and keyboard focus like any tooltip, and also on
 * click or tap, because a hover-only hint does not exist on a touch screen.
 */
"use client";

import { CircleHelp } from "lucide-react";
import { useState } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export function InfoTip({
  label,
  children,
  className,
}: {
  /** What the hint is about, for screen readers: "About tempo". */
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          // Tap toggles; preventDefault stops a tap inside a <label> from also
          // activating the labelled control.
          onClick={(e) => {
            e.preventDefault();
            setOpen((v) => !v);
          }}
          className={cn(
            "inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
            className,
          )}
        >
          <CircleHelp className="size-4" aria-hidden />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-64 text-left leading-snug">{children}</TooltipContent>
    </Tooltip>
  );
}
