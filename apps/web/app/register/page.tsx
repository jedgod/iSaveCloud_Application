//apps/web/app/register/page.tsx
'use client';

import React, {useEffect, useState} from 'react';
import {useRouter} from 'next/navigation';
import {Controller, useForm, type FieldErrors} from 'react-hook-form';
import {zodResolver} from '@hookform/resolvers/zod';
import {Lock, ShieldCheck, UserPlus} from 'lucide-react';
import {
  buildRegistrationPayload,
  createAccountSchema,
  registrationConsents,
  registrationDefaultValues,
  registrationFieldGroups,
  type CreateAccountFormValues,
  type RegistrationField,
  type RegistrationTextFieldName,
} from '@isavecloud/shared';
import {useI18n} from '@/components/i18n-provider';
import {REGISTRATION_CITY_FALLBACKS, REGISTRATION_COUNTRIES, REGISTRATION_DIALING_CODES, REGISTRATION_LANGUAGES, REGISTRATION_STATE_FALLBACKS} from '@/lib/registration-options';

// Mirrors the mobile CreateAccountScreen: same three steps, same fields, same
// validation schema and same request payload (all from @isavecloud/shared).
const inputTypes = {date: 'date', email: 'email', phone: 'tel'} as const;

const stepFields: RegistrationTextFieldName[][] = [
  registrationFieldGroups.identity.map(field => field.name),
  registrationFieldGroups.contact.map(field => field.name),
];

export default function CreateAccountPage() {
  const {t, tx} = useI18n();
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [message, setMessage] = useState('');
  const [verificationUrl, setVerificationUrl] = useState('');
  const [created, setCreated] = useState(false);

  const {
    control,
    register,
    handleSubmit,
    trigger,
    getValues,
    setValue,
    watch,
    formState: {errors, isSubmitting},
  } = useForm<CreateAccountFormValues>({
    resolver: zodResolver(createAccountSchema),
    defaultValues: registrationDefaultValues,
  });
  const selectedCountry = watch('country');
  const selectedDialingCode = watch('countryCode');
  const [stateOptions, setStateOptions] = useState<string[]>([]);
  const [cityOptions, setCityOptions] = useState<string[]>([]);
  const [locationsLoading, setLocationsLoading] = useState(false);
  const [locationsError, setLocationsError] = useState('');
  const [manualState, setManualState] = useState(false);
  const [manualCity, setManualCity] = useState(false);

  useEffect(() => {
    const country = REGISTRATION_COUNTRIES.find(item => item.name === selectedCountry);
    setValue('countryCode', country ? REGISTRATION_DIALING_CODES[country.code] || '' : '', {shouldValidate: false});
    setValue('stateProvince', '');
    setValue('city', '');
    setManualState(false);
    setManualCity(false);
    setStateOptions([]);
    setCityOptions([]);
    setLocationsError('');
    if (!selectedCountry) return;
    const controller = new AbortController();
    setLocationsLoading(true);
    fetch(`/api/registration/cities?country=${encodeURIComponent(selectedCountry)}`, {cache: 'no-store', signal: controller.signal})
      .then(async response => {
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'Location choices are temporarily unavailable.');
        return result as {stateProvinces?: string[]; cities?: string[]};
      })
      .then(result => {
        if (controller.signal.aborted) return;
        setStateOptions(result.stateProvinces?.length ? result.stateProvinces : (REGISTRATION_STATE_FALLBACKS[selectedCountry] || []));
        setCityOptions(result.cities?.length ? result.cities : (REGISTRATION_CITY_FALLBACKS[selectedCountry] || []));
      })
      .catch(error => {
        if (controller.signal.aborted) return;
        setStateOptions(REGISTRATION_STATE_FALLBACKS[selectedCountry] || []);
        setCityOptions(REGISTRATION_CITY_FALLBACKS[selectedCountry] || []);
        setLocationsError(error instanceof Error ? error.message : 'Location choices are temporarily unavailable.');
      })
      .finally(() => { if (!controller.signal.aborted) setLocationsLoading(false); });
    return () => controller.abort();
  }, [selectedCountry, setValue]);

  async function continueToNextStep() {
    const valid = await trigger(stepFields[step]);
    if (valid) setStep(current => current + 1);
  }

  // Submit-time errors can sit on an earlier step; send the user back to it.
  function onInvalid(invalid: FieldErrors<CreateAccountFormValues>) {
    const firstInvalidStep = stepFields.findIndex(fields => fields.some(name => invalid[name]));
    if (firstInvalidStep >= 0) setStep(firstInvalidStep);
  }

  async function onSubmit(values: CreateAccountFormValues) {
    setMessage('');
    setVerificationUrl('');

    try {
      const response = await fetch('/api/auth/register', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(buildRegistrationPayload(values)),
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(data?.error || data?.message || t('web.register.accountCreationFailed'));
      }

      setVerificationUrl(data?.verificationUrl || '');
      setMessage(data?.message || 'Account created. Verify your email to continue.');
      setCreated(true);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t('web.register.somethingWentWrong'));
    }
  }

  function renderField(field: RegistrationField | {name: 'username'; label: string; placeholder: string}) {
    const input = 'input' in field ? field.input : undefined;
    const error = errors[field.name]?.message;
    const selectOptions = field.name === 'gender'
      ? ['Male', 'Female']
      : field.name === 'country'
      ? REGISTRATION_COUNTRIES.map(country => country.name)
      : field.name === 'preferredLanguage'
      ? REGISTRATION_LANGUAGES
      : null;

    if (selectOptions) {
      return (
        <div key={field.name}>
          <label htmlFor={`reg-${field.name}`} className="mb-1.5 block text-xs font-semibold">{tx(field.label)}</label>
          <select id={`reg-${field.name}`} aria-invalid={error ? true : undefined} className="w-full rounded-none border bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500" {...register(field.name)}>
            <option value="">{field.name === 'gender' ? 'Select Male or Female' : `Select ${field.name === 'country' ? 'a country' : 'a language'}`}</option>
            {selectOptions.map(option => <option key={option} value={option}>{option}</option>)}
          </select>
          {error ? <p className="mt-1 text-xs font-medium text-red-600">{tx(error)}</p> : null}
        </div>
      );
    }

    if (field.name === 'countryCode') {
      return (
        <div key={field.name}>
          <label htmlFor="reg-countryCode" className="mb-1.5 block text-xs font-semibold">{tx(field.label)}</label>
          <input id="reg-countryCode" type="text" inputMode="tel" readOnly value={selectedDialingCode} placeholder="Select a country first" aria-readonly="true" aria-invalid={error ? true : undefined} className="w-full cursor-not-allowed rounded-none border bg-slate-100 px-3 py-2 text-sm outline-none" {...register('countryCode')} />
          <p className="mt-1 text-xs text-slate-500">Automatically set from your selected country.</p>
          {error ? <p className="mt-1 text-xs font-medium text-red-600">{tx(error)}</p> : null}
        </div>
      );
    }

    if (field.name === 'stateProvince' || field.name === 'city') {
      const locationField = field.name;
      const isState = locationField === 'stateProvince';
      const options = isState ? stateOptions : cityOptions;
      const manualEntry = isState ? manualState : manualCity;
      const setManualEntry = isState ? setManualState : setManualCity;
      const canUseManualEntry = Boolean(selectedCountry) && !locationsLoading && options.length === 0;
      return (
        <div key={locationField}>
          <label htmlFor={`reg-${locationField}`} className="mb-1.5 block text-xs font-semibold">{tx(field.label)}</label>
          {manualEntry || canUseManualEntry ? (
            <input id={`reg-${locationField}`} type="text" autoComplete={isState ? 'address-level1' : 'address-level2'} placeholder={isState ? 'Enter your state or province' : 'Enter your city'} aria-invalid={error ? true : undefined} className="w-full rounded-none border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500" {...register(locationField)} />
          ) : (
            <select id={`reg-${locationField}`} aria-invalid={error ? true : undefined} disabled={!selectedCountry || locationsLoading} className="w-full rounded-none border bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-slate-100" {...register(locationField, {onChange: event => { const useManual = event.target.value === '__manual__'; setManualEntry(useManual); if (useManual) setValue(locationField, '', {shouldValidate: false}); }})}>
              <option value="">{locationsLoading ? `Loading ${isState ? 'states and provinces' : 'cities'}…` : selectedCountry ? `Select ${isState ? 'a state or province' : 'a city'}` : 'Select a country first'}</option>
              {options.map(option => <option key={option} value={option}>{option}</option>)}
              <option value="__manual__">Not listed — enter it manually</option>
            </select>
          )}
          {manualEntry ? <p className="mt-1 text-xs text-slate-500">Enter the {isState ? 'state or province' : 'city'} for {selectedCountry}.</p> : null}
          {locationsError ? <p className="mt-1 text-xs text-amber-700">{locationsError} You can enter this location manually.</p> : null}
          {error ? <p className="mt-1 text-xs font-medium text-red-600">{tx(error)}</p> : null}
        </div>
      );
    }

    return (
      <div key={field.name}>
        <label htmlFor={`reg-${field.name}`} className="mb-1.5 block text-xs font-semibold">
          {tx(field.label)}
        </label>
        <input
          id={`reg-${field.name}`}
          type={input ? inputTypes[input] : 'text'}
          min={input === 'date' ? '1900-01-01' : undefined}
          max={input === 'date' ? (() => { const date = new Date(); date.setUTCFullYear(date.getUTCFullYear() - 18); return date.toISOString().slice(0, 10); })() : undefined}
          inputMode={input === 'phone' ? 'tel' : undefined}
          autoCapitalize={input === 'email' ? 'none' : undefined}
          autoCorrect="off"
          placeholder={tx(field.placeholder)}
          aria-invalid={error ? true : undefined}
          className="w-full rounded-none border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500"
          {...register(field.name)}
        />
        {error ? <p className="mt-1 text-xs font-medium text-red-600">{tx(error)}</p> : null}
      </div>
    );
  }

  function renderPassword(name: 'password' | 'confirmPassword', label: string, placeholder: string) {
    const error = errors[name]?.message;

    return (
      <div key={name}>
        <label htmlFor={`reg-${name}`} className="mb-1.5 block text-xs font-semibold">
          {label}
        </label>
        <input
          id={`reg-${name}`}
          type="password"
          autoCapitalize="none"
          autoComplete="new-password"
          placeholder={placeholder}
          aria-invalid={error ? true : undefined}
          className="w-full rounded-none border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500"
          {...register(name)}
        />
        {error ? <p className="mt-1 text-xs font-medium text-red-600">{tx(error)}</p> : null}
      </div>
    );
  }

  function renderConsent(name: keyof CreateAccountFormValues & string, label: string) {
    const error = errors[name as keyof CreateAccountFormValues]?.message;

    return (
      <Controller
        key={name}
        control={control}
        name={name as 'acceptTerms'}
        render={({field: {value, onChange}}) => (
          <div>
            <label className="flex cursor-pointer items-start gap-3 rounded-none border p-2.5 hover:bg-slate-50">
              <input
                type="checkbox"
                checked={Boolean(value)}
                onChange={event => onChange(event.target.checked)}
                className="mt-1 h-4 w-4"
              />
              <span className="text-xs font-medium text-slate-700">{tx(label)}</span>
            </label>
            {error ? <p className="mt-1 text-xs font-medium text-red-600">{tx(String(error))}</p> : null}
          </div>
        )}
      />
    );
  }

  const titles = [t('m.createAccountScreen.createYourAccount'), tx('Contact information'), tx('Secure login')];
  const subtitles = [
    t('m.createAccountScreen.tellUsWhoOwnsThis'),
    t('m.createAccountScreen.addVerifiedWaysForIsavecloud'),
    t('m.createAccountScreen.chooseStrongCredentialsAndReview'),
  ];

  return (
    <main className="min-h-screen bg-slate-950 text-white">
      <div className="mx-auto grid min-h-screen max-w-7xl grid-cols-1 lg:grid-cols-2">
        <section className="hidden min-h-0 flex-col border-r border-white/10 bg-linear-to-br from-blue-950 via-slate-950 to-slate-900 px-10 py-8 lg:flex">
          <div>
            <div className="mb-5 flex items-center gap-3">
              <div className="flex h-14 w-14 items-center justify-center rounded-none bg-white shadow-lg shadow-blue-500/20">
                <img src="/isavecloud-logo.png" alt={t('web.register.isavecloud')} className="h-11 w-11 object-contain" />
              </div>
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.24em] text-blue-200">{t('web.register.isavecloud')}</p>
                <p className="mt-1 text-xs text-slate-400">{t('web.register.secureRecoveryAccount')}</p>
              </div>
            </div>

            <h1 className="max-w-xl text-4xl font-bold leading-tight tracking-tight xl:text-[42px]">
              {t('web.register.createYourIsaveCloudAccount')}
            </h1>
            <p className="mt-4 max-w-xl text-sm leading-6 text-slate-300">
              {t('web.register.securelyStoreDeviceIdentifiersRecovery')}
            </p>

            <div className="mt-7 grid gap-3">
              <Feature
                icon={<Lock />}
                title={t('web.register.encryptedDeviceVault')}
                text={t('web.register.saveImeiSerialNumbersOwnership')}
              />
              <Feature
                icon={<ShieldCheck />}
                title={t('web.register.2faReadyRecoveryAccount')}
                text={t('web.register.startWithSecurityControlsPrepared')}
              />
              <Feature
                icon={<UserPlus />}
                title={t('web.register.newUserRegistration')}
                text={t('m.createAccountScreen.chooseStrongCredentialsAndReview')}
              />
            </div>
          </div>
        </section>

        <section className="flex min-h-screen items-start justify-center p-4 lg:px-7 lg:py-5">
          {created ? (
            <div className="w-full max-w-xl rounded-none border border-white/10 bg-white p-6 text-slate-950 shadow-2xl xl:max-w-2xl">
              <h2 className="text-2xl font-bold">{t('web.createAccount.accountCreated')}</h2>
              <p className="mt-3 text-sm text-slate-600">{message}</p>
              <p className="mt-1 text-xs text-slate-500">{getValues('email')}</p>
              {verificationUrl ? (
                <a href={verificationUrl} className="mt-4 inline-block text-sm font-bold text-blue-700 underline">
                  {t('web.createAccount.openVerificationLink')}
                </a>
              ) : null}
              <button
                type="button"
                onClick={() => router.push('/login')}
                className="mt-6 w-full rounded-none bg-blue-600 px-5 py-3 text-sm font-bold text-white hover:bg-blue-700">
                {t('login.signIn')}
              </button>
            </div>
          ) : (
            <form
              onSubmit={handleSubmit(onSubmit, onInvalid)}
              noValidate
              className="w-full max-w-xl rounded-none border border-white/10 bg-white p-4 text-slate-950 shadow-2xl xl:max-w-2xl">
              <div className="mb-2 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <img src="/isavecloud-logo.png" alt={t('web.register.isavecloud')} className="h-9 w-9 object-contain" />
                  <span className="text-xs font-black uppercase tracking-wide text-slate-600">
                    {t('web.register.isavecloud')}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => router.push('/login')}
                  className="rounded-none border border-blue-600 px-4 py-1.5 text-xs font-bold text-blue-700 transition hover:bg-blue-50">
                  {t('login.signIn')}
                </button>
              </div>

              <div className="mb-2 flex gap-2">
                {[0, 1, 2].map(item => (
                  <div key={item} className={`h-1.5 flex-1 rounded ${item <= step ? 'bg-blue-600' : 'bg-slate-200'}`} />
                ))}
              </div>
              <p className="mb-4 text-right text-xs font-bold text-slate-500">
                {t('web.createAccount.step')} {step + 1} {t('m.createAccountScreen.of3')}
              </p>

              <div className="mb-4">
                <h2 className="text-2xl font-bold">{titles[step]}</h2>
                <p className="mt-1 text-xs text-slate-500">{subtitles[step]}</p>
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                {step === 0 ? registrationFieldGroups.identity.map(renderField) : null}
                {step === 1 ? registrationFieldGroups.contact.map(renderField) : null}
                {step === 2 ? (
                  <>
                    {renderField({
                      name: 'username',
                      label: t('m.createAccountScreen.username'),
                      placeholder: t('web.createAccount.optional'),
                    })}
                    <div className="hidden md:block" />
                    {renderPassword('password', t('m.createAccountScreen.password'), t('m.createAccountScreen.atLeast12Characters'))}
                    {renderPassword('confirmPassword', t('m.createAccountScreen.confirmPassword'), t('m.createAccountScreen.reEnterYourPassword'))}
                  </>
                ) : null}
              </div>

              {step === 2 ? (
                <div className="mt-4 space-y-2">
                  <p className="text-sm font-black text-slate-800">{t('m.createAccountScreen.privacyLegal')}</p>
                  {registrationConsents.map(consent => renderConsent(consent.name, consent.label))}
                  {renderConsent('productUpdates', t('m.createAccountScreen.sendMeOptionalProductUpdates'))}
                  <p className="text-xs leading-5 text-slate-600">
                    Read the{' '}
                    <a href="/terms" className="font-semibold text-blue-700 underline">Terms of Service</a> and{' '}
                    <a href="/privacy" className="font-semibold text-blue-700 underline">Privacy Policy</a>. These documents are drafts pending final review.
                  </p>
                  <p className="text-xs leading-5 text-slate-600" data-testid="trial-disclosure">
                    Your account starts on a 15-day Free trial (1 device, 1 recovery case, 0.5 GB storage). When the trial ends without a paid plan,
                    service features such as device tracking, Lost Mode, uploads, backups and exports are suspended. You can still sign in, upgrade
                    and keep your stored data and records.
                  </p>
                </div>
              ) : null}

              {message ? (
                <div className="mt-5 rounded-none border bg-slate-50 p-3 text-xs font-medium">
                  <p>{message}</p>
                </div>
              ) : null}

              <div className="mt-4 flex gap-3">
                {step > 0 ? (
                  <button
                    type="button"
                    onClick={() => setStep(current => current - 1)}
                    className="rounded-none border border-slate-300 px-5 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50">
                    {t('web.advanced.back')}
                  </button>
                ) : null}
                {step < 2 ? (
                  <button
                    type="button"
                    onClick={() => void continueToNextStep()}
                    className="flex-1 rounded-none bg-blue-600 px-5 py-3 text-sm font-bold text-white shadow-lg shadow-blue-600/25 transition hover:bg-blue-700">
                    {t('web.advanced.continue')}
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="flex-1 rounded-none bg-blue-600 px-5 py-3 text-sm font-bold text-white shadow-lg shadow-blue-600/25 transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600 disabled:shadow-none">
                    {isSubmitting ? t('web.register.creatingAccount') : t('login.createAccount')}
                  </button>
                )}
              </div>
            </form>
          )}
        </section>
      </div>
    </main>
  );
}

function Feature({icon, title, text}: {icon: React.ReactNode; title: string; text: string}) {
  return (
    <div className="flex items-start gap-4 rounded-none border border-white/10 bg-white/5 p-4">
      <div className="mt-0.5 text-blue-300">{icon}</div>
      <div>
        <p className="text-sm font-semibold text-slate-100">{title}</p>
        <p className="mt-1 text-xs leading-5 text-slate-400">{text}</p>
      </div>
    </div>
  );
}
