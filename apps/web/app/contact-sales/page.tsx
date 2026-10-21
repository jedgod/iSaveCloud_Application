'use client';

import Link from 'next/link';
import {Building2, Mail, Phone} from 'lucide-react';
import {useI18n} from '@/components/i18n-provider';

export default function ContactSalesPage() {
  const {t} = useI18n();
  return (
    <main className="min-h-screen bg-[#f6f9ff] px-6 py-10 text-[#071a44]">
      <section className="mx-auto max-w-3xl rounded-xl border border-blue-200 bg-white p-8 shadow-sm">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-violet-100 text-violet-700">
            <Building2 className="h-5 w-5" />
          </span>
          <h1 className="text-3xl font-black text-[#0b1f4f]">{t('web.contactSales.contactSales')}</h1>
        </div>

        <p className="mt-3 text-sm font-semibold text-[#274577]">
          {t('web.contactSales.enterpriseAndAgencyPlansAre')}
        </p>

        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <a
            href="mailto:sales@isavecloud.com"
            className="rounded-lg border border-blue-200 bg-[#f8fbff] p-4 text-sm font-black text-[#0b1f4f] hover:bg-blue-50">
            <span className="flex items-center gap-2">
              <Mail className="h-4 w-4" /> sales@isavecloud.com
            </span>
          </a>
          <a
            href="tel:+18005551212"
            className="rounded-lg border border-blue-200 bg-[#f8fbff] p-4 text-sm font-black text-[#0b1f4f] hover:bg-blue-50">
            <span className="flex items-center gap-2">
              <Phone className="h-4 w-4" /> +1 (800) 555-1212
            </span>
          </a>
        </div>

        <div className="mt-8 flex flex-wrap gap-3">
          <Link
            href="/billing"
            className="rounded-md bg-blue-700 px-5 py-2.5 text-sm font-black text-white hover:bg-blue-800">
            {t('web.planId.backToBilling')}
          </Link>
          <Link
            href="/billing/plans/enterprise"
            className="rounded-md border border-blue-300 bg-white px-5 py-2.5 text-sm font-black text-[#0b1f4f] hover:bg-blue-50">
            {t('web.contactSales.viewEnterprisePlan')}
          </Link>
        </div>
      </section>
    </main>
  );
}
