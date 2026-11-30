import { pick, type UiLocale } from "@/lib/ui-locale";
import { PRODUCT_MEMBERS } from "@/lib/ui-strings/workspace";
import { CopyInviteLink } from "./copy-invite-link";

export function ProductInviteResult({ url, emailSent, locale = "zh-CN" }: { url: string; emailSent: boolean; locale?: UiLocale }) {
  return (
    <p className="invite-result">
      <a href={url} target="_blank" rel="noreferrer">{pick(locale, PRODUCT_MEMBERS.openInviteLink)}</a>
      <CopyInviteLink url={url} locale={locale} />
      <span>{emailSent ? pick(locale, PRODUCT_MEMBERS.invitedEmailSent) : pick(locale, PRODUCT_MEMBERS.invitedEmailFallback)}</span>
    </p>
  );
}
