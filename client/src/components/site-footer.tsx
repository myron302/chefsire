// client/src/components/site-footer.tsx
//
// Site-wide footer links. Before this, no page outside /signup linked to About, Contact, Terms or Privacy at all, so
// a signed-out visitor on the home page had no way to reach them (GPT's public check, 2026-12-19).
import { Link } from "wouter";

export const SITE_INFO_LINKS = [
  { href: "/about", label: "About" },
  { href: "/contact", label: "Contact" },
  { href: "/terms", label: "Terms" },
  { href: "/privacy", label: "Privacy" },
] as const;

export default function SiteFooter() {
  return (
    <footer data-site-footer className="border-t border-border mt-8 px-4 py-6 text-sm text-muted-foreground">
      <nav aria-label="Site information" className="max-w-7xl mx-auto flex flex-wrap items-center justify-center gap-x-6 gap-y-2">
        {SITE_INFO_LINKS.map((item) => (
          <Link key={item.href} href={item.href} className="hover:text-orange-600 underline-offset-4 hover:underline">
            {item.label}
          </Link>
        ))}
      </nav>
    </footer>
  );
}
