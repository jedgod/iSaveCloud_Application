import { NextResponse } from "next/server";
import { setSessionCookies } from '@/lib/auth-cookies';

const BACKEND_BASE =
  process.env.INTERNAL_API_BASE_URL ||
  process.env.NEXT_PRIVATE_API_BASE_URL ||
  "http://localhost:4000/api";

export async function POST(req: Request) {
  const body = await req.json();

  if (!body.email || !body.password) {
    return NextResponse.json(
      { error: "Missing required fields" },
      { status: 400 }
    );
  }

  try {
    const response = await fetch(`${BACKEND_BASE.replace(/\/$/, "")}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...body,
        fullName:
          body.fullName ||
          [body.firstName, body.lastName].filter(Boolean).join(" ").trim() ||
          body.name,
      }),
      cache: "no-store",
    });

    const data = await response.json().catch(() => ({}));
    return setSessionCookies(NextResponse.json(data, { status: response.status }), data, true);
  } catch {
    // Local fallback keeps the web demo usable if the API process is stopped.
  }

  const now = Date.now();
  const fullName =
    [body.firstName, body.lastName].filter(Boolean).join(" ").trim() ||
    body.name ||
    "iSaveCloud User";
  const userId = body.userId || `ISAVE-${new Date().getFullYear()}-${String(now).slice(-6)}`;

  return NextResponse.json({
    ok: true,
    message: "Account created. Please verify your email to activate your 30-day Basic Trial.",
    verificationUrl: `/verify-email?token=local-verification-${now}`,
    user: {
      id: `usr_${now}`,
      userId,
      fullName,
      name: fullName,
      email: body.email,
      phone: body.phone,
      country: body.country,
      role: "user",
      planId: "basic_trial",
      tier: "BASIC",
      trialEnd: new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString(),
      subscriptionStatus: "trialing",
      twoFactorEnabled: body.enable2FA,
    },
  });
}
