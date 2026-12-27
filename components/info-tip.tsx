/**
 * components/info-tip.tsx — the small "?" beside a control, with one sentence
 * about it. It opens on hover and keyboard focus like any tooltip, and also on
 * a click or tap, because a paired phone has no hover.
 */
"use client";

import { CircleHelp } from "lucide-react";
import { useRef, useState } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export function InfoTip({ about, children }: { about: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  // The tooltip closes itself on pointer down, before the click arrives. A second
  // tap has to leave it closed. A mouse opened it by pointing, so there a click
  // has to leave it open.
  const openAfterClick = useRef(true);
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={`About ${about}`}
          onPointerDown={(e) => {
            openAfterClick.current = e.pointerType === "mouse" || !open;
          }}
          onClick={(e) => {
            // Without this the tooltip's own click handler closes it again.
            e.preventDefault();
            // detail is 0 for Enter and Space.
            setOpen(e.detail === 0 ? !open : openAfterClick.current);
          }}
          className="-my-[5px] inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <CircleHelp className="size-4" aria-hidden />
        </button>
      </TooltipTrigger>
      <TooltipContent collisionPadding={8} className="max-w-64 text-left leading-snug" data-testid="info-tip">
        {children}
      </TooltipContent>
    </Tooltip>
  );
}
