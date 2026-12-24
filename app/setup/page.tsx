/**
 * /setup — first-run setup: look at this computer, pick models that fit, and
 * choose a lyric writer. Offered on first launch and always available from
 * Settings.
 */
import { SetupWizard } from "@/components/setup/setup-wizard";

export const dynamic = "force-dynamic";

export default function SetupPage() {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8">
      <h1 className="text-2xl font-semibold tracking-tight">Set up Wavesmith</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        A minute or two. Every step can be skipped and changed later.
      </p>
      <div className="mt-6">
        <SetupWizard />
      </div>
    </main>
  );
}
