/**
 * lib/theme/suggestions.ts — named colours offered next to each colour picker,
 * so nobody has to open one. A test checks that every accent here works on
 * every look without being corrected.
 */
import type { Mode } from "./look";

interface Suggestion {
  name: string;
  hex: string;
}

export const SUGGESTIONS: Record<Mode, { accent: readonly Suggestion[]; background: readonly Suggestion[] }> = {
  dark: {
    accent: [
      { name: "Amber", hex: "#f0b454" },
      { name: "Coral", hex: "#ff8a70" },
      { name: "Pink", hex: "#ff85b8" },
      { name: "Violet", hex: "#b69cff" },
      { name: "Blue", hex: "#74b4ff" },
      { name: "Teal", hex: "#4fd1c0" },
      { name: "Green", hex: "#84d672" },
    ],
    background: [
      { name: "Black", hex: "#000000" },
      { name: "Charcoal", hex: "#1c1c1f" },
      { name: "Navy", hex: "#0d1730" },
      { name: "Forest", hex: "#0c1f17" },
      { name: "Plum", hex: "#22102a" },
      { name: "Wine", hex: "#2a0f16" },
      { name: "Cocoa", hex: "#241710" },
    ],
  },
  light: {
    accent: [
      { name: "Rust", hex: "#a8481c" },
      { name: "Red", hex: "#b3261e" },
      { name: "Berry", hex: "#a3205f" },
      { name: "Violet", hex: "#6a3fc0" },
      { name: "Blue", hex: "#1f5fb8" },
      { name: "Teal", hex: "#0b6b66" },
      { name: "Green", hex: "#2f6b2a" },
    ],
    background: [
      { name: "White", hex: "#ffffff" },
      { name: "Cream", hex: "#fbf4e4" },
      { name: "Sand", hex: "#f0e6d6" },
      { name: "Blush", hex: "#fbe9ea" },
      { name: "Lilac", hex: "#f0eafb" },
      { name: "Sky", hex: "#e6f1fb" },
      { name: "Mint", hex: "#e6f6ec" },
    ],
  },
};
