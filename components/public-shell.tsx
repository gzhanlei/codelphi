import Link from "next/link";
import { pick } from "@/lib/ui-locale";
import { resolveUiLocale } from "@/lib/ui-locale-server";
import { COMMON_LABELS, NAV_LABELS, SIDEBAR_NOTE } from "@/lib/ui-strings";
import { LanguageSwitcher } from "./language-switcher";
import { Brand, ShellFrame } from "./shell-frame";
import { ShellNav } from "./shell-nav";

const PUBLIC_NAV_ITEMS = [
  { href: "/login", icon: "⌁", labelKey: "publicHome" },
  { href: "/skills/codelphi-radar", icon: "◎", labelKey: "radarGuide" },
  { href: "/pricing", icon: "◇", labelKey: "pricing" },
  { href: "/mcp", icon: "⌗", labelKey: "mcp" },
  { href: "/terms", icon: "§", labelKey: "terms" },
  { href: "/data-notice", icon: "◌", labelKey: "dataNotice" },
] as const;

/** 公开页外壳：/login 是公开首页，当前项由浏览器真实路径计算。 */
export async function PublicShell({ children }: { activeHref?: string; children: React.ReactNode }) {
  const locale = await resolveUiLocale();
  const items = PUBLIC_NAV_ITEMS.map((item) => ({ href: item.href, icon: item.icon, label: pick(locale, NAV_LABELS[item.labelKey]) }));
  return (
    <ShellFrame
      sidebar={
        <>
          <Brand locale={locale} />
          <ShellNav items={items} ariaLabel={pick(locale, COMMON_LABELS.siteNavAria)} />
          <div className="sidebar-note">CODE → CONTEXT<br />{pick(locale, SIDEBAR_NOTE).split("\n")[1]}</div>
        </>
      }
      topbar={
        <>
          <span className="environment"><i />CoDelphi</span>
          <div className="user-menu">
            <LanguageSwitcher locale={locale} />
            <Link href="/login" className="text-button">{pick(locale, COMMON_LABELS.login)}</Link>
          </div>
        </>
      }
    >
      {children}
    </ShellFrame>
  );
}
