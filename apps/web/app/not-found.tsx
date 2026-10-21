import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="grid min-h-screen place-items-center bg-slate-950 p-6 text-white">
      <div className="max-w-md text-center">
        <p className="text-sm font-semibold text-blue-300">404</p>
        <h1 className="mt-2 text-2xl font-semibold">Page not found</h1>
        <p className="mt-3 text-slate-300">
          The link may have changed. Return to your dashboard to find what you
          need.
        </p>
        <Link
          href="/dashboard"
          className="mt-6 inline-block rounded-lg bg-blue-600 px-5 py-3 font-semibold hover:bg-blue-500">
          Go to dashboard
        </Link>
      </div>
    </main>
  );
}
