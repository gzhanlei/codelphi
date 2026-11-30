import { NextResponse } from "next/server";
import { appUrl } from "@/lib/env";
import { clearSession } from "@/lib/session";
import { safeNextPath } from "@/lib/oauth";

async function logoutNext(request: Request) {
  try {
    const form = await request.formData();
    return safeNextPath(String(form.get("next") ?? ""));
  } catch {
    return "/";
  }
}

export async function POST(request: Request) {
  const next = await logoutNext(request);
  await clearSession();
  return NextResponse.redirect(new URL(next === "/" ? "/login" : next, appUrl()), 303);
}
