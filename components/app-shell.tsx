import type { SessionUser } from "@/lib/types";
import { currentOrganization, type Organization } from "@/lib/organizations";
import { isPlatformAdmin } from "@/lib/platform-admin";
import { userDisplayName, userInitial } from "@/lib/user-display";
import { pick } from "@/lib/ui-locale";
import { resolveUiLocale } from "@/lib/ui-locale-server";
import { COMMON_LABELS, NAV_LABELS, SIDEBAR_NOTE } from "@/lib/ui-strings";
import { LanguageSwitcher } from "./language-switcher";
import { Brand, ShellFrame } from "./shell-frame";
import { ShellNav } from "./shell-nav";

interface MainNavItem {
  href: string;
  icon: string;
  labelKey: keyof typeof NAV_LABELS;
  admin?: boolean;
}

export const MAIN_NAV_ITEMS: readonly MainNavItem[] = [
  { href: "/", icon: "⌁", labelKey: "overview" },
  { href: "/organizations", icon: "◈", labelKey: "organizations" },
  { href: "/admin/feedback", icon: "◌", labelKey: "adminFeedback", admin: true },
  { href: "/admin/pay", icon: "¥", labelKey: "adminPay", admin: true },
  { href: "/admin/costs", icon: "≈", labelKey: "adminCosts", admin: true },
  { href: "/integrations", icon: "⌘", labelKey: "integrations" },
  { href: "/mcp", icon: "⌗", labelKey: "mcp" },
  { href: "/skills/codelphi-radar", icon: "◎", labelKey: "radarGuide" },
  { href: "/settings", icon: "⚙", labelKey: "settings" },
  { href: "/pricing", icon: "◇", labelKey: "pricing" },
];

interface AppShellProps {
  user: SessionUser;
  organization?: Organization;
  organizationName?: string;
  activeHref?: string;
  children: React.ReactNode;
}

export async function AppShell({ user, organization: providedOrganization, organizationName, children }: AppShellProps) {
  const [locale, organization] = await Promise.all([
    resolveUiLocale(),
    providedOrganization ? Promise.resolve(providedOrganization) : currentOrganization(user),
  ]);
  const platformAdmin = isPlatformAdmin(user, organization);
  const items = MAIN_NAV_ITEMS
    .filter((item) => !item.admin || platformAdmin)
    .map((item) => ({ href: item.href, icon: item.icon, label: pick(locale, NAV_LABELS[item.labelKey]) }));
  return (
    <ShellFrame
      sidebar={
        <>
          <Brand locale={locale} />
          <ShellNav
            items={items}
            ariaLabel={pick(locale, COMMON_LABELS.mainNavAria)}
            externalItem={{ href: "https://app.chandler.work", icon: "↗", label: pick(locale, NAV_LABELS.chandler) }}
          />
          <div className="sidebar-note">CODE → CONTEXT<br />{pick(locale, SIDEBAR_NOTE).split("\n")[1]}</div>
        </>
      }
      topbar={
        <>
          <span className="environment"><i />{organization.name || organizationName || pick(locale, COMMON_LABELS.workspaceFallback)}</span>
          <div className="user-menu">
            <LanguageSwitcher locale={locale} />
            <span className="avatar">{userInitial(user)}</span>
            <span className="user-name">{userDisplayName(user)}</span>
            <form action="/auth/logout" method="post"><button className="text-button" type="submit">{pick(locale, COMMON_LABELS.logout)}</button></form>
          </div>
        </>
      }
    >
      {children}
    </ShellFrame>
  );
}
