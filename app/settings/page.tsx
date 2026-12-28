import { SettingsView } from "@/components/settings/settings-view";

export const dynamic = "force-dynamic";

export default function SettingsPage() {
  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-8">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Settings</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">This computer</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Wavesmith does its work on the computer it runs on. It contacts another one only for what you choose below: a
        service, a download, or a check for updates. Each service is optional and uses your own account.
      </p>
      <div className="mt-6">
        <SettingsView />
      </div>
    </main>
  );
}
