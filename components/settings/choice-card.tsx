/**
 * components/settings/choice-card.tsx — one option in a "pick one" list, shown
 * as a card: a name, a plain sentence about it, a status badge, and — when it
 * is the chosen one — its own settings underneath.
 *
 * Behaves as a radio button for keyboards and screen readers (the parent is
 * the radiogroup); the whole header is the click target.
 */
"use client";

import { cn } from "@/lib/utils";

export type BadgeTone = "ok" | "warn" | "muted";

export function StatusBadge({ tone, children }: { tone: BadgeTone; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium",
        tone === "ok" && "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
        tone === "warn" && "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
        tone === "muted" && "border-border bg-muted text-muted-foreground",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "size-1.5 rounded-full",
          tone === "ok" && "bg-emerald-500",
          tone === "warn" && "bg-amber-500",
          tone === "muted" && "bg-muted-foreground/60",
        )}
      />
      {children}
    </span>
  );
}

export function ChoiceCard({
  selected,
  onSelect,
  title,
  summary,
  badge,
  tag,
  testId,
  children,
}: {
  selected: boolean;
  onSelect: () => void;
  title: string;
  summary: string;
  badge?: React.ReactNode;
  /** Small label after the title, e.g. "Experimental". */
  tag?: string;
  testId?: string;
  /** Settings for this choice; shown only while it is selected. */
  children?: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "rounded-lg border transition-colors",
        selected ? "border-primary/60 bg-accent/30" : "border-border hover:bg-accent/20",
      )}
    >
      <button
        type="button"
        role="radio"
        aria-checked={selected}
        data-testid={testId}
        onClick={onSelect}
        className="flex w-full items-start gap-3 rounded-lg p-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span
          aria-hidden
          className={cn(
            "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border",
            selected ? "border-primary" : "border-muted-foreground/50",
          )}
        >
          {selected ? <span className="size-2 rounded-full bg-primary" /> : null}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{title}</span>
            {tag ? (
              <span className="rounded border px-1.5 py-px text-[0.6875rem] uppercase tracking-wide text-muted-foreground">
                {tag}
              </span>
            ) : null}
          </span>
          <span className="mt-0.5 block text-sm text-muted-foreground">{summary}</span>
        </span>
        {badge}
      </button>
      {selected && children ? <div className="border-t px-3 py-3 sm:pl-10">{children}</div> : null}
    </div>
  );
}

/** The "what is sent / whose rules" facts under a choice. */
export function PrivacyFacts({
  sends,
  rules,
  policyUrl,
  policyLabel = "Read their content rules",
}: {
  sends: string;
  rules: string;
  policyUrl: string | null;
  policyLabel?: string;
}) {
  return (
    <dl className="grid gap-1.5 text-sm">
      <div>
        <dt className="inline font-medium">What is sent: </dt>
        <dd className="inline text-muted-foreground">{sends}</dd>
      </div>
      <div>
        <dt className="inline font-medium">Content rules: </dt>
        <dd className="inline text-muted-foreground">
          {rules}{" "}
          {policyUrl ? (
            <a
              href={policyUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="underline underline-offset-2 hover:text-foreground"
            >
              {policyLabel}
            </a>
          ) : null}
        </dd>
      </div>
    </dl>
  );
}
