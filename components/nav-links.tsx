/**
 * components/nav-links.tsx — primary navigation (Create · Library · Guide ·
 * Settings).
 *
 * One set of links serves both shell layouts: app/look.css lays them out as a
 * top bar or a sidebar depending on the active look. Each item pairs an icon
 * with a text label and marks the current page (aria-current), so location is
 * never conveyed by colour alone.
 */
"use client";

import { BookOpen, Disc3, Settings2, Sparkles } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/", label: "Create", icon: Sparkles, match: (p: string) => p === "/" },
  { href: "/library", label: "Library", icon: Disc3, match: (p: string) => p.startsWith("/library") },
  { href: "/guide", label: "Guide", icon: BookOpen, match: (p: string) => p.startsWith("/guide") },
  {
    href: "/settings",
    label: "Settings",
    icon: Settings2,
    match: (p: string) => p.startsWith("/settings") || p.startsWith("/setup"),
  },
] as const;

export function NavLinks() {
  const pathname = usePathname();
  return (
    <nav className="ws-nav-links" aria-label="Main">
      {ITEMS.map(({ href, label, icon: Icon, match }) => (
        <Link
          key={href}
          href={href}
          className="ws-nav-link"
          aria-current={match(pathname) ? "page" : undefined}
        >
          <Icon aria-hidden="true" />
          {label}
        </Link>
      ))}
    </nav>
  );
}
