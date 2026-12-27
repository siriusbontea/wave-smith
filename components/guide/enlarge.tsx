/**
 * components/guide/enlarge.tsx — a picture that opens large, on top of the page.
 *
 * On a phone the pictures in the text are too small to read, and Wavesmith on a
 * Home Screen has no Back button, so the picture must not be a page of its own.
 * The browser's own <dialog> keeps the keyboard inside and closes on Escape.
 * It exists only while it is open. The page behind it is never locked.
 */
"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

interface Picture {
  src: string;
  alt: string;
  width: number;
  height: number;
}

export function Enlarge(picture: Picture) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={opener}
        type="button"
        aria-haspopup="dialog"
        className="block w-fit max-w-full cursor-zoom-in rounded-lg text-left"
        onClick={() => setOpen(true)}
      >
        <span className="sr-only">Enlarge picture: </span>
        <Image {...picture} alt={picture.alt} unoptimized loading="lazy" className="h-auto max-w-full rounded-lg border" />
      </button>
      {open ? (
        <Large
          {...picture}
          onClose={() => {
            setOpen(false);
            // Safari does not focus a button that is pressed, so it would not go back by itself.
            opener.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}
    </>
  );
}

function Large({ src, alt, width, height, onClose }: Picture & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label="Enlarged picture"
      data-testid="guide-large"
      className="m-0 h-dvh max-h-none w-screen max-w-none flex-col bg-background text-foreground open:flex"
      onClose={onClose}
      // The space bar scrolls here. It must not reach the player.
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="flex items-center justify-end border-b px-4 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <Button variant="outline" onClick={() => dialog.current?.close()}>
          Close
        </Button>
      </div>
      {/* Real size, so on a phone it is moved with a finger, or with the arrow keys. */}
      <div
        role="region"
        aria-label="Picture, scroll to see all of it"
        tabIndex={0}
        className="min-h-0 flex-1 overflow-auto overscroll-contain p-4"
      >
        <Image src={src} alt={alt} width={width} height={height} unoptimized loading="eager" className="mx-auto h-auto max-w-none" style={{ width }} />
      </div>
    </dialog>
  );
}
