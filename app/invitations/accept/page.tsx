import Link from "next/link";
import { getSessionUser } from "@/lib/session";
import { resolveUiLocale } from "@/lib/ui-locale-server";
import { pick, type UiLocale } from "@/lib/ui-locale";
import { INVITATION_ACCEPT } from "@/lib/ui-strings/workspace";
import { resolveInvitation, type InvitationView } from "./invitation";

export const dynamic = "force-dynamic";

function InviteNotice({ title, children }: { title: string; children: React.ReactNode }) {
  return <main className="status-page"><span className="eyebrow">WORKSPACE INVITATION</span><h1>{title}</h1>{children}</main>;
}

function roleLabel(locale: UiLocale, role: string) {
  return pick(locale, role === "editor" ? INVITATION_ACCEPT.editorRole : INVITATION_ACCEPT.viewerRole);
}

function errorMessage(locale: UiLocale, error: string | undefined, invitation: InvitationView) {
  const L = INVITATION_ACCEPT;
  if (error === "email_mismatch") {
    return `${pick(locale, L.mismatchPrefix)}${invitation.email}${pick(locale, L.mismatchSuffix)}`;
  }
  if (error === "session_required") return pick(locale, L.sessionRequiredBody);
  if (error === "failure") return pick(locale, L.failureBody);
  return null;
}

export default async function AcceptInvitationPage({ searchParams }: { searchParams: Promise<{ token?: string; error?: string }> }) {
  const { token = "", error } = await searchParams;
  const locale = await resolveUiLocale();
  const L = INVITATION_ACCEPT;
  let invitation: InvitationView | null = null;
  let lookupFailed = false;
  try {
    invitation = token ? await resolveInvitation(token) : null;
  } catch {
    lookupFailed = true;
  }
  if (lookupFailed) {
    return <InviteNotice title={pick(locale, L.failureTitle)}><p>{pick(locale, L.failureBody)}</p><Link className="primary-button" href={`/invitations/accept?token=${encodeURIComponent(token)}`}>{pick(locale, L.reloginButton)}</Link></InviteNotice>;
  }
  if (!invitation) {
    return <InviteNotice title={pick(locale, L.invalidTitle)}><p>{pick(locale, L.invalidBody)}</p><Link className="primary-button" href="/">{pick(locale, L.backHome)}</Link></InviteNotice>;
  }

  const targetLabel = `${pick(locale, invitation.kind === "product" ? L.productTargetPrefix : L.workspaceTargetPrefix)}${invitation.targetName}${pick(locale, L.targetSuffix)}`;
  const next = `/invitations/accept?token=${encodeURIComponent(token)}`;
  const user = await getSessionUser();
  const message = errorMessage(locale, error, invitation);
  const details = <p>{pick(locale, L.bodyPrefix)}<strong>{targetLabel}</strong>{pick(locale, L.bodyRolePrefix)}<strong>{roleLabel(locale, invitation.role)}</strong>{pick(locale, L.bodyEmailPrefix)}{invitation.email}{pick(locale, L.bodyEmailSuffix)}</p>;

  if (!user) {
    return <InviteNotice title={pick(locale, L.acceptTitle)}>
      {details}
      {message ? <p className="error-banner" role="alert">{message}</p> : null}
      <p><Link className="primary-button" href={`/login?next=${encodeURIComponent(next)}`}>{pick(locale, L.loginAcceptButton)}</Link></p>
      <p><Link className="secondary-button" href={`/register?next=${encodeURIComponent(next)}`}>{pick(locale, L.registerAcceptButton)}</Link></p>
    </InviteNotice>;
  }

  return <InviteNotice title={pick(locale, L.acceptTitle)}>
    {details}
    <p>{pick(locale, L.currentAccountPrefix)}<strong>{user.email ?? user.sub}</strong></p>
    {message ? <p className="error-banner" role="alert">{message}</p> : null}
    <form action="/api/invitations/accept" method="post">
      <input type="hidden" name="token" value={token} />
      <button className="primary-button" type="submit">{pick(locale, L.acceptButton)}</button>
    </form>
    <p><Link className="secondary-button" href="/organizations">{pick(locale, L.cancelButton)}</Link></p>
    <form action="/auth/logout" method="post">
      <input type="hidden" name="next" value={`/login?next=${encodeURIComponent(next)}`} />
      <button className="text-button" type="submit">{pick(locale, L.switchAccountButton)}</button>
    </form>
  </InviteNotice>;
}
