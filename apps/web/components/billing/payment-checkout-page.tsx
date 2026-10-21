'use client';

import {type FormEvent, useEffect, useState} from 'react';
import Image from 'next/image';
import {useRouter} from 'next/navigation';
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
import {sessionStore, type AuthSession} from '@/lib/auth';
import {useI18n} from '@/components/i18n-provider';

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
type PaymentErrors = Partial<
  Record<'cardNumber' | 'expiryDate' | 'cvc' | 'zipCode', string>
>;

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
  const {t} = useI18n();
  const router = useRouter();
  const [planKey, setPlanKey] = useState<PlanKey>('pro');
  const selectedPlan = PLAN_OPTIONS[planKey];
  const [loading, setLoading] = useState(false);
  const [cardNumber, setCardNumber] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [cvc, setCvc] = useState('');
  const [zipCode, setZipCode] = useState('');
  const [errors, setErrors] = useState<PaymentErrors>({});
  const [paymentStatus, setPaymentStatus] = useState('');

  useEffect(() => {
    setPlanKey(readPlanFromQuery());
  }, []);

  function formatCardNumber(value: string) {
    return value
      .replace(/\D/g, '')
      .slice(0, 19)
      .replace(/(.{4})/g, '$1 ')
      .trim();
  }

  function formatExpiryDate(value: string) {
    const digits = value.replace(/\D/g, '').slice(0, 4);
    if (digits.length <= 2) return digits;
    return `${digits.slice(0, 2)} / ${digits.slice(2)}`;
  }

  function luhnCheck(value: string) {
    const digits = value.replace(/\D/g, '');
    let sum = 0;
    let shouldDouble = false;

    for (let index = digits.length - 1; index >= 0; index -= 1) {
      let digit = Number(digits[index]);
      if (shouldDouble) {
        digit *= 2;
        if (digit > 9) digit -= 9;
      }
      sum += digit;
      shouldDouble = !shouldDouble;
    }

    return digits.length >= 13 && sum % 10 === 0;
  }

  function validatePaymentForm() {
    const nextErrors: PaymentErrors = {};
    const cardDigits = cardNumber.replace(/\D/g, '');
    const expiryDigits = expiryDate.replace(/\D/g, '');
    const month = Number(expiryDigits.slice(0, 2));
    const year = Number(`20${expiryDigits.slice(2, 4)}`);
    const expiry = new Date(year, month);
    const now = new Date();
    const currentMonth = new Date(now.getFullYear(), now.getMonth() + 1);

    if (!luhnCheck(cardDigits)) {
      nextErrors.cardNumber = t('web.paymentCheckoutPage.enterAValidCardNumber');
    }

    if (
      expiryDigits.length !== 4 ||
      month < 1 ||
      month > 12 ||
      expiry <= currentMonth
    ) {
      nextErrors.expiryDate = t('web.paymentCheckoutPage.enterAValidFutureExpiry');
    }

    if (!/^\d{3,4}$/.test(cvc)) {
      nextErrors.cvc = t('web.paymentCheckoutPage.enterAValid3Or');
    }

    if (!/^[0-9A-Za-z][0-9A-Za-z\s-]{2,9}$/.test(zipCode.trim())) {
      nextErrors.zipCode = t('web.paymentCheckoutPage.enterAValidZipOr');
    }

    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  }

  async function handlePayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPaymentStatus('');

    if (!validatePaymentForm()) {
      setPaymentStatus(t('web.paymentCheckoutPage.fixTheHighlightedPaymentFields'));
      return;
    }

    setLoading(true);

    try {
      const res = await fetch('/api/billing/confirm-payment', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          planId: selectedPlan.id,
          productId: selectedPlan.productId,
          billingZip: zipCode.trim(),
        }),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data?.accessToken) {
        setPaymentStatus(data?.error || t('web.paymentCheckoutPage.paymentCouldNotBeCompleted'));
        return;
      }

      sessionStore.save(data as AuthSession, 'local');
      setPaymentStatus(t('web.paymentCheckoutPage.paymentApprovedOpeningYourDashboard'));
      router.replace('/dashboard?payment=success');
    } catch (error) {
      setPaymentStatus(
        error instanceof Error ? error.message : t('web.paymentCheckoutPage.paymentServiceUnavailable'),
      );
    } finally {
      setLoading(false);
    }
  }

  function fieldClass(field: keyof PaymentErrors) {
    return errors[field]
      ? 'h-10 border-red-400 bg-red-50 text-base focus:border-red-500 focus:ring-red-100'
      : 'h-10 text-base';
  }

  return (
    <main className="min-h-screen bg-[#f2f6ff] text-slate-900">
      <header className="border-b border-slate-200 bg-white/95">
        <div className="mx-auto flex w-full max-w-[1040px] items-center justify-between px-4 py-2 sm:px-5">
          <Image
            src="/isavecloud-logo.png"
            alt={t('web.register.isavecloud')}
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
              {t('web.settings.needHelp')}
            </a>
            <a
              href="mailto:support@isavecloud.com"
              className="inline-flex items-center gap-2 text-blue-700 hover:text-blue-800">
              <Mail className="h-4 w-4" />
              {t('web.fallback.contactSupport')}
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
            {t('web.paymentCheckoutPage.completeYourPayment')}
          </h1>

          <p className="mx-auto mt-1.5 max-w-xl text-center text-sm font-medium text-slate-600">
            {t('web.paymentCheckoutPage.securelyCompleteYourIsavecloudUpgrade')}
          </p>

          <form
            className="mx-auto mt-4 max-w-[520px] space-y-2.5"
            onSubmit={handlePayment}
            noValidate>
            <div>
              <label className="mb-1.5 block text-sm font-bold text-slate-700">
                {t('web.paymentCheckoutPage.cardNumber')}
              </label>
              <Input
                placeholder="1234 5678 9012 3456"
                inputMode="numeric"
                autoComplete="cc-number"
                value={cardNumber}
                onChange={event => {
                  setCardNumber(formatCardNumber(event.target.value));
                  setErrors(previous => ({...previous, cardNumber: undefined}));
                }}
                className={fieldClass('cardNumber')}
              />
              {errors.cardNumber ? (
                <p className="mt-1 text-xs font-semibold text-red-600">
                  {errors.cardNumber}
                </p>
              ) : null}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-sm font-bold text-slate-700">
                  {t('web.registerDevice.expiryDate')}
                </label>
                <Input
                  placeholder={t('web.paymentCheckoutPage.mmYy')}
                  inputMode="numeric"
                  autoComplete="cc-exp"
                  value={expiryDate}
                  onChange={event => {
                    setExpiryDate(formatExpiryDate(event.target.value));
                    setErrors(previous => ({
                      ...previous,
                      expiryDate: undefined,
                    }));
                  }}
                  className={fieldClass('expiryDate')}
                />
                {errors.expiryDate ? (
                  <p className="mt-1 text-xs font-semibold text-red-600">
                    {errors.expiryDate}
                  </p>
                ) : null}
              </div>

              <div>
                <label className="mb-1.5 block text-sm font-bold text-slate-700">
                  {t('web.paymentCheckoutPage.cvc')}
                </label>
                <Input
                  placeholder="123"
                  inputMode="numeric"
                  autoComplete="cc-csc"
                  value={cvc}
                  onChange={event => {
                    setCvc(event.target.value.replace(/\D/g, '').slice(0, 4));
                    setErrors(previous => ({...previous, cvc: undefined}));
                  }}
                  className={fieldClass('cvc')}
                />
                {errors.cvc ? (
                  <p className="mt-1 text-xs font-semibold text-red-600">
                    {errors.cvc}
                  </p>
                ) : null}
              </div>
            </div>

            <div className="max-w-[230px]">
              <label className="mb-1.5 block text-sm font-bold text-slate-700">
                {t('web.paymentCheckoutPage.zipCode')}
              </label>
              <Input
                autoComplete="postal-code"
                value={zipCode}
                onChange={event => {
                  setZipCode(event.target.value.slice(0, 10));
                  setErrors(previous => ({...previous, zipCode: undefined}));
                }}
                className={fieldClass('zipCode')}
              />
              {errors.zipCode ? (
                <p className="mt-1 text-xs font-semibold text-red-600">
                  {errors.zipCode}
                </p>
              ) : null}
            </div>

            <Button
              type="submit"
              disabled={loading}
              className="h-10 w-full rounded-md bg-emerald-600 text-base font-extrabold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60">
              <Lock className="mr-2 h-5 w-5" />
              {loading
                ? t('web.paymentCheckoutPage.processingPayment')
                : t('web.paymentCheckoutPage.paySecurelyNow')}
            </Button>

            {paymentStatus ? (
              <p
                className={`text-center text-xs font-bold ${
                  paymentStatus.includes('approved')
                    ? 'text-emerald-700'
                    : 'text-red-600'
                }`}>
                {paymentStatus}
              </p>
            ) : null}

            <p className="text-center text-xs font-semibold text-slate-600">
              {t('web.paymentCheckoutPage.youWillBeCharged')} {selectedPlan.price} today.
            </p>

            <Button
              asChild
              variant="outline"
              className="h-10 w-full rounded-md border-slate-900 bg-white text-sm font-black text-slate-950 shadow-sm hover:bg-slate-50 hover:text-slate-950">
              <a href="/dashboard" className="text-slate-950">
                <X className="mr-2 h-4 w-4 text-slate-950" />
                <span className="text-slate-950">{t('web.paymentCheckoutPage.cancelPayment')}</span>
              </a>
            </Button>

            <div>
              <h2 className="text-xl font-black tracking-normal text-slate-700">
                {t('web.paymentCheckoutPage.trust')}
              </h2>
              <div className="mt-2">
                <Image
                  src="/trustedcards.png"
                  alt={t('web.paymentCheckoutPage.acceptedCardsVisaMastercardAmerican')}
                  width={420}
                  height={70}
                  className="h-14 w-auto max-w-full object-contain"
                />
              </div>
            </div>
          </form>
        </section>

        <aside className="space-y-4">
          <section className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
            <div className="bg-blue-800 px-5 py-3">
              <h2 className="text-xl font-black text-white">{t('web.paymentCheckoutPage.orderSummary')}</h2>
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
                    {t('web.paymentCheckoutPage.billedMonthly')}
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
              {t('web.paymentCheckoutPage.needHelpWithYourOrder')}
            </h3>

            <Button
              asChild
              className="mt-4 h-11 w-full border border-blue-800 bg-white text-base font-black text-blue-950 shadow-sm hover:bg-blue-50 hover:text-blue-950">
              <a href="mailto:support@isavecloud.com" className="text-blue-950">
                <Mail className="mr-2 h-4 w-4 text-blue-950" />
                <span className="text-blue-950">{t('web.fallback.contactSupport')}</span>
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
            <span className="text-slate-900">{t('web.paymentCheckoutPage.secureCheckout')}</span> {t('web.paymentCheckoutPage.yourPaymentIsProtectedBy')}
          </p>
        </div>
      </section>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto grid w-full max-w-[1040px] gap-5 px-4 py-4 sm:px-5 lg:grid-cols-[1fr_2fr_1fr]">
          <div>
            <Image
              src="/isavecloud-logo.png"
              alt={t('web.register.isavecloud')}
              width={180}
              height={48}
              className="h-10 w-auto"
            />
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <FooterColumn
              title={t('web.paymentCheckoutPage.product')}
              items={['Features', 'Pricing', 'Benefits']}
            />
            <FooterColumn
              title={t('nav.support')}
              items={['Help Center', 'Contact Us', 'System Status']}
            />
            <FooterColumn
              title={t('web.paymentCheckoutPage.legal')}
              items={['Privacy Policy', t('web.dashboard.termsOfService'), 'Refund Policy']}
            />
            <FooterColumn
              title={t('web.paymentCheckoutPage.company')}
              items={['About Us', 'Careers', 'Blog']}
            />
          </div>

          <div className="flex flex-col justify-between">
            <div className="inline-flex items-start gap-2 text-emerald-700">
              <ShieldCheck className="h-5 w-5" />
              <div>
                <p className="text-sm font-black text-slate-900">
                  {t('web.paymentCheckoutPage.256BitSslEncrypted')}
                </p>
                <p className="text-xs font-semibold text-slate-600">
                  {t('web.paymentCheckoutPage.yourSecurityIsOurPriority')}
                </p>
              </div>
            </div>

            <div className="mt-4">
              <Image
                src="/trustedcards.png"
                alt={t('web.paymentCheckoutPage.acceptedPaymentCards')}
                width={180}
                height={34}
                className="h-8 w-auto object-contain"
              />
            </div>
          </div>
        </div>

        <div className="bg-blue-950 py-3">
          <div className="mx-auto flex w-full max-w-[1040px] items-center justify-between px-4 text-xs font-semibold text-blue-100 sm:px-5">
            <span>{t('web.billingPageClient.2026IsavecloudAllRightsReserved')}</span>
            <span>{t('web.paymentCheckoutPage.secureTrustedRecovered')}</span>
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
