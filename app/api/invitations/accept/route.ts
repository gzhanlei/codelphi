import { NextResponse } from "next/server";
import { appUrl } from "@/lib/env";
import { acceptOrganizationInvitation, tokenSchema } from "@/lib/invitation-tokens";
import { acceptProductInvitation } from "@/lib/product-members";
import { getSessionUser } from "@/lib/session";
import { resolveInvitation } from "@/app/invitations/accept/invitation";

type AcceptanceError = "email_mismatch" | "failure" | "invalid" | "session_required";

function confirmationRedirect(token: string, error: AcceptanceError) {
  const url = new URL("/invitations/accept", appUrl());
  if (token) url.searchParams.set("token", token);
  url.searchParams.set("error", error);
  return NextResponse.redirect(url, { status: 303 });
}

export async function POST(request: Request) {
  let token = "";
  try {
    const form = await request.formData();
    token = String(form.get("token") ?? "");
  } catch {
    return confirmationRedirect("", "invalid");
  }

  if (!tokenSchema.safeParse(token).success) return confirmationRedirect("", "invalid");

  let user;
  try {
    user = await getSessionUser();
  } catch {
    return confirmationRedirect(token, "failure");
  }
  if (!user) return confirmationRedirect(token, "session_required");

  let invitation;
  try {
    invitation = await resolveInvitation(token);
  } catch {
    return confirmationRedirect(token, "failure");
  }
  if (!invitation) return confirmationRedirect(token, "invalid");

  let successPath: string;
  try {
    if (invitation.kind === "product") {
      const accepted = await acceptProductInvitation(user, token);
      successPath = `/products/${accepted.organizationSlug}/${accepted.productSlug}`;
    } else {
      await acceptOrganizationInvitation(user, token);
      successPath = "/organizations";
    }
  } catch (error) {
    const code = error instanceof Error && error.message === "invitation_email_mismatch" ? "email_mismatch" : "failure";
    return confirmationRedirect(token, code);
  }

  return NextResponse.redirect(new URL(successPath, appUrl()), { status: 303 });
}
