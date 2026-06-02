'use client';

import {useEffect, useState} from 'react';
import Image from 'next/image';
import {
  Check,
  CreditCard,
  Headphones,
  HelpCircle,
  Lock,
  Mail,
  ShieldCheck,
  X,
} from 'lucide-react';

import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';

const API_BASE = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '') || '/api';

const PLAN_OPTIONS = {
  basic: {
    id: 'basic',
    name: 'Basic Plan',
    productId: 'isavecloud_basic_monthly',
    price: '$19.99',
    period: '/ month',
    features: [
      '10 GB Cloud Storage',
      'Up to 5 Devices',
      'Standard Evidence Management',
      'Email Support',
      'Basic Export',
      'Core Security',
    ],
  },
  pro: {
    id: 'pro',
    name: 'Professional Plan',
    productId: 'isavecloud_pro_monthly',
    price: '$29.99',
    period: '/ month',
    features: [
      '20 GB Cloud Storage',
      'Up to 25 Devices',
      'Advanced Evidence Management',
      'Team Collaboration',
      'Priority Support',
      'API Access',
    ],
  },
  enterprise: {
    id: 'enterprise',
    name: 'Enterprise Plan',
    productId: 'isavecloud_enterprise_monthly',
    price: '$99.99',
    period: '/ month',
    features: [
      '110 GB Cloud Storage',
      'Unlimited Devices',
      'Forensic Evidence Controls',
      'Dedicated Success Team',
      '24/7 Priority Support',
      'Compliance Center + API Access',
    ],
  },
};

type PlanKey = keyof typeof PLAN_OPTIONS;

function readPlanFromQuery(): PlanKey {
  const value =
    new URLSearchParams(window.location.search).get('plan')?.toLowerCase() ||
    'pro';

  if (value === 'basic' || value === 'enterprise' || value === 'pro') {
    return value;
  }

  return 'pro';
}

export function PaymentCheckoutPage() {
  const [planKey, setPlanKey] = useState<PlanKey>('pro');
  const selectedPlan = PLAN_OPTIONS[planKey];
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setPlanKey(readPlanFromQuery());
  }, []);

  async function handlePayment() {
    setLoading(true);

    try {
      const token =
        localStorage.getItem('isavecloud_token') ||
        localStorage.getItem('isavecloud.accessToken') ||
        localStorage.getItem('isavecloud_auth_token');

      const res = await fetch(`${API_BASE}/billing/revenuecat/checkout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? {Authorization: `Bearer ${token}`} : {}),
        },
        body: JSON.stringify({
          planId: selectedPlan.id,
          productId: selectedPlan.productId,
        }),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data?.checkoutUrl) {
        window.location.href = `/payment/fallback?plan=${selectedPlan.id}`;
        return;
      }

      window.location.href = data.checkoutUrl;
    } catch {
      window.location.href = `/payment/fallback?plan=${selectedPlan.id}`;
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#f2f6ff] text-slate-900">
      <header className="border-b border-slate-200 bg-white/95">
        <div className="mx-auto flex w-full max-w-[1040px] items-center justify-between px-4 py-2 sm:px-5">
          <Image
            src="/isavecloud-logo.png"
            alt="iSaveCloud"
            width={178}
            height={50}
            priority
            className="h-10 w-auto"
          />

          <div className="flex items-center gap-5 text-sm font-bold text-slate-700">
            <a
              href="mailto:support@isavecloud.com"
              className="inline-flex items-center gap-2 hover:text-blue-700">
              <HelpCircle className="h-4 w-4" />
              Need help?
            </a>
            <a
              href="mailto:support@isavecloud.com"
              className="inline-flex items-center gap-2 text-blue-700 hover:text-blue-800">
              <Mail className="h-4 w-4" />
              Contact Support
            </a>
          </div>
        </div>
      </header>

      <div className="mx-auto grid w-full max-w-[1040px] gap-4 px-4 py-4 sm:px-5 lg:grid-cols-[1.55fr_0.95fr]">
        <section className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-[20px] bg-blue-700 text-white shadow-sm">
            <CreditCard className="h-8 w-8" />
          </div>

          <h1 className="mt-2 text-center text-3xl font-black tracking-normal text-slate-950">
            Complete Your Payment
          </h1>

          <p className="mx-auto mt-1.5 max-w-xl text-center text-sm font-medium text-slate-600">
            Securely complete your iSaveCloud upgrade through RevenueCat and our
            encrypted payment processing system.
          </p>

          <div className="mx-auto mt-4 max-w-[520px] space-y-2.5">
            <div>
              <label className="mb-1.5 block text-sm font-bold text-slate-700">
                Card Number
              </label>
              <Input
                placeholder="1234 5678 9012 3456"
                className="h-10 text-base"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-sm font-bold text-slate-700">
                  Expiry Date
                </label>
                <Input placeholder="MM / YY" className="h-10 text-base" />
              </div>

              <div>
                <label className="mb-1.5 block text-sm font-bold text-slate-700">
                  CVC
                </label>
                <Input placeholder="123" className="h-10 text-base" />
              </div>
            </div>

            <div className="max-w-[230px]">
              <label className="mb-1.5 block text-sm font-bold text-slate-700">
                Zip Code
              </label>
              <Input className="h-10 text-base" />
            </div>

            <Button
              onClick={handlePayment}
              disabled={loading}
              className="h-10 w-full rounded-md bg-emerald-600 text-base font-extrabold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60">
              <Lock className="mr-2 h-5 w-5" />
              {loading
                ? 'Redirecting to Secure Checkout...'
                : 'Pay Securely Now'}
            </Button>

            <p className="text-center text-xs font-semibold text-slate-600">
              You will be charged {selectedPlan.price} today.
            </p>

            <Button
              asChild
              variant="outline"
              className="h-10 w-full rounded-md border-slate-900 bg-white text-sm font-black text-slate-950 shadow-sm hover:bg-slate-50 hover:text-slate-950">
              <a href="/dashboard" className="text-slate-950">
                <X className="mr-2 h-4 w-4 text-slate-950" />
                <span className="text-slate-950">Cancel Payment</span>
              </a>
            </Button>

            <div>
              <h2 className="text-xl font-black tracking-normal text-slate-700">
                Trust
              </h2>
              <div className="mt-2">
                <Image
                  src="/trustedcards.png"
                  alt="Accepted cards: Visa, Mastercard, American Express, Discover"
                  width={420}
                  height={70}
                  className="h-14 w-auto max-w-full object-contain"
                />
              </div>
            </div>
          </div>
        </section>

        <aside className="space-y-4">
          <section className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
            <div className="bg-blue-800 px-5 py-3">
              <h2 className="text-xl font-black text-white">Order Summary</h2>
            </div>

            <div className="px-5 py-4">
              <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-4">
                <h3 className="text-xl font-black text-slate-900">
                  {selectedPlan.name}
                </h3>
                <div className="text-right">
                  <div className="text-xl font-black text-slate-900">
                    {selectedPlan.price}{' '}
                    <span className="text-base font-bold text-slate-600">
                      {selectedPlan.period}
                    </span>
                  </div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Billed monthly
                  </p>
                </div>
              </div>

              <ul className="mt-4 space-y-2.5">
                {selectedPlan.features.map(feature => (
                  <li
                    key={feature}
                    className="flex items-start gap-3 text-sm font-semibold text-slate-700">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
                    {feature}
                  </li>
                ))}
              </ul>
            </div>
          </section>

          <section className="rounded-lg border border-blue-100 bg-[#eef4ff] p-4">
            <h3 className="text-lg font-black text-slate-900">
              Need help with your order?
            </h3>

            <Button
              asChild
              className="mt-4 h-11 w-full border border-blue-800 bg-white text-base font-black text-blue-950 shadow-sm hover:bg-blue-50 hover:text-blue-950">
              <a href="mailto:support@isavecloud.com" className="text-blue-950">
                <Mail className="mr-2 h-4 w-4 text-blue-950" />
                <span className="text-blue-950">Contact Support</span>
              </a>
            </Button>

            <p className="mt-4 inline-flex items-center gap-2 text-sm font-black text-slate-800">
              <Headphones className="h-4 w-4 text-blue-700" />
              +1 (240) 901 5567
            </p>
          </section>
        </aside>
      </div>

      <section className="mx-auto w-full max-w-[1040px] px-4 pb-4 sm:px-5">
        <div className="flex items-center gap-3 rounded-lg border border-blue-200 bg-gradient-to-r from-blue-50 to-sky-50 px-5 py-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-600 text-white">
            <Check className="h-4 w-4" />
          </div>

          <p className="text-base font-bold text-slate-700">
            <span className="text-slate-900">Secure Checkout.</span> Your
            payment is protected by industry-standard encryption.
          </p>
        </div>
      </section>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto grid w-full max-w-[1040px] gap-5 px-4 py-4 sm:px-5 lg:grid-cols-[1fr_2fr_1fr]">
          <div>
            <Image
              src="/isavecloud-logo.png"
              alt="iSaveCloud"
              width={180}
              height={48}
              className="h-10 w-auto"
            />
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <FooterColumn
              title="Product"
              items={['Features', 'Pricing', 'Benefits']}
            />
            <FooterColumn
              title="Support"
              items={['Help Center', 'Contact Us', 'System Status']}
            />
            <FooterColumn
              title="Legal"
              items={['Privacy Policy', 'Terms of Service', 'Refund Policy']}
            />
            <FooterColumn
              title="Company"
              items={['About Us', 'Careers', 'Blog']}
            />
          </div>

          <div className="flex flex-col justify-between">
            <div className="inline-flex items-start gap-2 text-emerald-700">
              <ShieldCheck className="h-5 w-5" />
              <div>
                <p className="text-sm font-black text-slate-900">
                  256-bit SSL Encrypted
                </p>
                <p className="text-xs font-semibold text-slate-600">
                  Your security is our priority
                </p>
              </div>
            </div>

            <div className="mt-4">
              <Image
                src="/trustedcards.png"
                alt="Accepted payment cards"
                width={180}
                height={34}
                className="h-8 w-auto object-contain"
              />
            </div>
          </div>
        </div>

        <div className="bg-blue-950 py-3">
          <div className="mx-auto flex w-full max-w-[1040px] items-center justify-between px-4 text-xs font-semibold text-blue-100 sm:px-5">
            <span>© 2026 iSaveCloud. All rights reserved.</span>
            <span>Secure. Trusted. Recovered.</span>
          </div>
        </div>
      </footer>
    </main>
  );
}

function FooterColumn({title, items}: {title: string; items: string[]}) {
  return (
    <div>
      <h3 className="text-sm font-black text-slate-900">{title}</h3>
      <ul className="mt-2 space-y-1.5">
        {items.map(item => (
          <li key={item} className="text-sm font-semibold text-slate-600">
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}
