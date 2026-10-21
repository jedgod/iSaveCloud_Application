import Link from 'next/link';
import type {ReactNode} from 'react';

export function LegalDocument({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <main className="min-h-dvh bg-slate-950 px-5 py-10 text-slate-100">
      <article className="mx-auto max-w-3xl">
        <Link href="/login" className="font-semibold text-blue-300">
          iSaveCloud
        </Link>
        <h1 className="mt-8 text-3xl font-semibold sm:text-4xl">{title}</h1>
        <p className="mt-3 text-sm text-slate-400">
          United States · Maryland · Draft updated October 21, 2026
        </p>
        <aside className="mt-6 rounded-xl border border-amber-500/50 bg-amber-950/40 p-4 text-sm leading-6 text-amber-100">
          Draft for review. These pages are not yet effective. Contact details,
          age eligibility, retention periods, vendors, and applicable legal
          requirements must be confirmed before launch.
        </aside>
        <div className="mt-8 space-y-8 text-base leading-7 [&_h2]:mb-3 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:text-white [&_p]:text-slate-300 [&_a]:text-blue-300 [&_a]:underline">
          {children}
        </div>
        <nav
          aria-label="Legal and account navigation"
          className="mt-10 flex flex-wrap gap-6 border-t border-slate-700 pt-6 text-sm text-blue-300">
          <Link href="/privacy">Privacy Policy</Link>
          <Link href="/terms">Terms of Service</Link>
          <Link href="/login">Sign in</Link>
        </nav>
      </article>
    </main>
  );
}
