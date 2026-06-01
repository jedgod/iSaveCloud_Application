import { NextResponse } from 'next/server';
import { clearSessionCookies } from '@/lib/auth-cookies';

export async function POST() {
  return clearSessionCookies(NextResponse.json({ ok: true }));
}