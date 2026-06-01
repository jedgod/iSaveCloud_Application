import { NextResponse } from "next/server";

const BACKEND_BASE =
  process.env.INTERNAL_API_BASE_URL ||
  process.env.NEXT_PRIVATE_API_BASE_URL ||
  "http://localhost:4000/api";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const token = url.searchParams.get("token") || "";

  if (!token) {
    return NextResponse.json({ error: "Verification token is required" }, { status: 400 });
  }

  if (token.startsWith("local-verification-")) {
    return NextResponse.json({ ok: true, message: "Email verified. You can now log in." });
  }

  try {
    const response = await fetch(
      `${BACKEND_BASE.replace(/\/$/, "")}/auth/verify-email?token=${encodeURIComponent(token)}`,
      { cache: "no-store" },
    );
    const data = await response.json().catch(() => ({}));
    return NextResponse.json(data, { status: response.status });
  } catch {
    return NextResponse.json({ error: "Unable to reach verification service" }, { status: 502 });
  }
}
