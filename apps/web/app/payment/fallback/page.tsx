import Link from 'next/link';
import {AlertTriangle, ArrowLeft, Mail, RefreshCcw} from 'lucide-react';

import {Button} from '@/components/ui/button';

export default function PaymentFallbackPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-100 px-4 py-10">
      <section className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-100 text-amber-700">
          <AlertTriangle className="h-7 w-7" />
        </div>

        <h1 className="mt-5 text-center text-3xl font-black text-slate-900">
          Payment Couldn&apos;t Be Completed
        </h1>

        <p className="mt-4 text-center text-sm font-medium leading-6 text-slate-600">
          We couldn&apos;t process your payment through RevenueCat. This may be
          due to a bank verification issue, network delay, or payment provider
          timeout. No charges were made.
        </p>

        <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:justify-center">
          <Button
            asChild
            variant="outline"
            className="border-slate-300 bg-white text-slate-900 hover:bg-slate-100">
            <Link href="/billing">
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back to Billing
            </Link>
          </Button>

          <Button asChild className="bg-blue-700 text-white hover:bg-blue-800">
            <Link href="/payment">
              <RefreshCcw className="mr-2 h-4 w-4" />
              Try Payment Again
            </Link>
          </Button>
        </div>

        <div className="mt-5 text-center">
          <Button
            asChild
            variant="ghost"
            className="text-blue-700 hover:bg-blue-50 hover:text-blue-800">
            <a href="mailto:support@isavecloud.com">
              <Mail className="mr-2 h-4 w-4" />
              Contact Support
            </a>
          </Button>
        </div>
      </section>
    </main>
  );
}
