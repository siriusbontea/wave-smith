/**
 * lib/setup-hints.ts — how to get a missing tool or model, shown behind a details toggle.
 *
 * Client components use it, so the command comes from /api/health. A paired phone gets
 * none: it could not type it, and it would show a folder of this computer.
 */
export function setupHint(command: string | null | undefined): string {
  return command
    ? `Open Terminal and type wavesmith stop. Then paste this line and press Return: ${command}`
    : "On the computer, stop Wavesmith and run its installer again. The Guide shows how.";
}
