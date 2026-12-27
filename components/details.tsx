/**
 * components/details.tsx — a closed "Details" for what is true and rarely needed:
 * folders, model names, figures. Nothing that a person has to act on goes in here.
 */
export function Details({ label = "Details", children, className = "" }: { label?: string; children: React.ReactNode; className?: string }) {
  return (
    <details className={`text-sm text-muted-foreground ${className}`}>
      <summary className="min-h-6 cursor-pointer">{label}</summary>
      <div className="mt-2 grid gap-2">{children}</div>
    </details>
  );
}

/** One line of a <dl>: the name on the left, the value on the right. */
export function Fact({ name, tip, children }: { name: string; tip?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 justify-between gap-4">
      <dt className="flex shrink-0 items-center gap-1 text-muted-foreground">
        {name}
        {tip}
      </dt>
      <dd className="min-w-0 text-right break-words">{children}</dd>
    </div>
  );
}
