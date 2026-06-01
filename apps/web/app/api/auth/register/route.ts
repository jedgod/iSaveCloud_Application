import { NextResponse } from "next/server";

const BACKEND_BASE =
  process.env.INTERNAL_API_BASE_URL ||
  process.env.NEXT_PRIVATE_API_BASE_URL ||
  "http://localhost:3801/api";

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
    if (response.status >= 500) {
      throw new Error("Upstream auth unavailable");
    }
    return NextResponse.json(data, { status: response.status });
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
    message: "Account created. Verify your email, then login to activate your 30-day free trial.",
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
      emailVerified: false,
      planId: null,
      tier: null,
      trialEnd: null,
      subscriptionStatus: "pending_verification",
      twoFactorEnabled: body.enable2FA,
    },
  });
}
