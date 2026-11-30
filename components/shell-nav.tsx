"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export interface ShellNavItem {
  href: string;
  icon: string;
  label: string;
}

export function isNavItemCurrent(pathname: string | null, href: string) {
  if (!pathname) return false;
  const current = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (href === "/" || href === "/login") return current === href;
  return current === href || current.startsWith(`${href}/`);
}

export function ShellNav({ items, ariaLabel, externalItem }: { items: ShellNavItem[]; ariaLabel: string; externalItem?: ShellNavItem }) {
  const pathname = usePathname();
  return (
    <nav className="main-nav" aria-label={ariaLabel}>
      {items.map((item) => {
        const current = isNavItemCurrent(pathname, item.href);
        return (
          <Link key={item.href} href={item.href} className={`nav-item${current ? " active" : ""}`} aria-current={current ? "page" : undefined}>
            <span aria-hidden="true">{item.icon}</span>{item.label}
          </Link>
        );
      })}
      {externalItem ? <a href={externalItem.href} className="nav-item" target="_blank" rel="noreferrer"><span aria-hidden="true">{externalItem.icon}</span>{externalItem.label}</a> : null}
    </nav>
  );
}
