/**
 * cli/menu-words.ts — the command's words in an alert of the menu bar app, which starts it with
 * WAVESMITH_FROM_MENU=1. A line to type that is an item of that menu is named as the item.
 * What the menu has no item for, such as the log, stays a line for Terminal.
 */
const ITEMS: Record<string, string> = { start: "Start", stop: "Stop", open: "Open Wavesmith", status: "Status", update: "Check for Updates…" };

export function menuWords(text: string): string {
  return text
    .replace(/(?:\b(?:run|type):? )?(?<![/\w-])wavesmith stop, then:? wavesmith (start|update)\b/g, (_, then: string) => `choose Stop in this menu, then ${ITEMS[then]}`)
    .replace(/(?:\b(?:run|type):? )?(?<![/\w-])wavesmith (start|stop|open|status|update)\b(?! --)/g, (_, word: string) => `choose ${ITEMS[word]} in this menu`);
}
