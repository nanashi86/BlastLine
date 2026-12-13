"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const LINKS = [
  { href: "/", label: "Compose" },
  { href: "/history", label: "Sent history" },
];

export function AppNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="flex items-center gap-1">
      {LINKS.map(({ href, label }) => (
        <Link
          key={href}
          href={href}
          aria-current={pathname === href ? "page" : undefined}
          className={cn("rounded-md px-2.5 py-1.5 text-sm", pathname === href ? "bg-canvas font-medium" : "text-muted hover:text-ink")}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
