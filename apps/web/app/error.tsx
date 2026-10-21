'use client';

import Link from 'next/link';

export default function ErrorPage({
  reset,
}: {
  error: Error & {digest?: string};
  reset: () => void;
}) {
  return (
    <main className="grid min-h-screen place-items-center bg-slate-950 p-6 text-white">
      <div className="max-w-md text-center" role="alert">
        <h1 className="text-2xl font-semibold">This page could not load</h1>
        <p className="mt-3 text-slate-300">
          Try again, or return to your dashboard to continue.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-4">
          <button
            type="button"
            onClick={reset}
            className="rounded-lg bg-blue-600 px-5 py-3 font-semibold hover:bg-blue-500">
            Try again
          </button>
          <Link
            href="/dashboard"
            className="rounded-lg border border-slate-500 px-5 py-3 hover:bg-white/10">
            Go to dashboard
          </Link>
        </div>
      </div>
    </main>
  );
}
