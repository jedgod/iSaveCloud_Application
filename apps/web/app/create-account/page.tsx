//apps/web/app/create-account/page.tsx
'use client';

import React, {useState} from 'react';
import {useRouter} from 'next/navigation';
import {useI18n} from '@/components/i18n-provider';

type FormState = {
  fullName: string;
  email: string;
  phone: string;
  country: string;
  password: string;
  confirmPassword: string;
  emailOtp: string;
  phoneOtp: string;
  pin: string;
  confirmPin: string;
  biometricEnabled: boolean;
  twoFactorEnabled: boolean;
  trustedDevice: boolean;
  deviceName: string;
  deviceType: string;
  platform: string;
  serialNumber: string;
  imei: string;
  meid: string;
  esn: string;
  emergencyName: string;
  emergencyPhone: string;
  emergencyEmail: string;
  locationConsent: boolean;
  theftAlertConsent: boolean;
  remoteLockConsent: boolean;
  backupConsent: boolean;
  terms: boolean;
  privacy: boolean;
  ageConfirm: boolean;
};

const initialForm: FormState = {
  fullName: '',
  email: '',
  phone: '',
  country: '',
  password: '',
  confirmPassword: '',
  emailOtp: '',
  phoneOtp: '',
  pin: '',
  confirmPin: '',
  biometricEnabled: true,
  twoFactorEnabled: true,
  trustedDevice: false,
  deviceName: '',
  deviceType: 'Smartphone',
  platform: '',
  serialNumber: '',
  imei: '',
  meid: '',
  esn: '',
  emergencyName: '',
  emergencyPhone: '',
  emergencyEmail: '',
  locationConsent: false,
  theftAlertConsent: false,
  remoteLockConsent: false,
  backupConsent: false,
  terms: false,
  privacy: false,
  ageConfirm: false,
};

const steps = [
  'Account',
  'Verify',
  'Security',
  'Device Vault',
  'Recovery Contact',
  'Consent',
];

const countries = [
  {value: '', label: 'Select country'},
  {value: 'US', label: 'United States'},
  {value: 'GH', label: 'Ghana'},
  {value: 'GB', label: 'United Kingdom'},
  {value: 'CA', label: 'Canada'},
  {value: 'AE', label: 'United Arab Emirates'},
];

const platforms = [
  {value: '', label: 'Select platform'},
  {value: 'Android', label: 'Android'},
  {value: 'iOS', label: 'iOS'},
  {value: 'Windows', label: 'Windows'},
  {value: 'macOS', label: 'macOS'},
];

const deviceTypes = ['Smartphone', 'Tablet', 'Laptop'];

const inputClassName =
  'w-full rounded-none border border-slate-700 bg-slate-950 px-4 py-2.5 text-xs text-white outline-none transition placeholder:text-slate-500 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20';

const panelClassName =
  'rounded-none border border-white/10 bg-slate-900/95 text-white shadow-2xl';

export default function CreateAccountPage(): React.JSX.Element {
  const {t, tx} = useI18n();
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [form, setForm] = useState<FormState>(initialForm);
  const [showPassword, setShowPassword] = useState(false);
  const [showPin, setShowPin] = useState(false);
  const [created, setCreated] = useState(false);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [verificationUrl, setVerificationUrl] = useState('');

  function update<K extends keyof FormState>(
    key: K,
    value: FormState[K],
  ): void {
    setForm(prev => ({...prev, [key]: value}));
  }

  function next(): void {
    setMessage('');
    setStep(prev => Math.min(prev + 1, steps.length - 1));
  }

  function back(): void {
    setMessage('');
    setStep(prev => Math.max(prev - 1, 0));
  }

  async function createAccount(): Promise<void> {
    setMessage('');

    if (form.fullName.trim().length < 2) {
      setStep(0);
      setMessage(t('web.createAccount.enterYourFullNameTo'));
      return;
    }

    if (form.email.trim().length < 4 || !form.email.includes('@')) {
      setStep(0);
      setMessage(t('web.createAccount.enterAValidEmailAddress'));
      return;
    }

    if (form.password.length < 8 || form.password !== form.confirmPassword) {
      setStep(0);
      setMessage('Use an 8+ character password and confirm it correctly.');
      return;
    }

    if (form.pin.length < 4 || form.pin !== form.confirmPin) {
      setStep(2);
      setMessage(t('web.createAccount.useA46Digit'));
      return;
    }

    if (!form.terms || !form.privacy || !form.ageConfirm) {
      setStep(5);
      setMessage(
        t('web.createAccount.acceptTheRequiredConsentItems'),
      );
      return;
    }

    setLoading(true);
    try {
      const response = await fetch('/api/auth/register', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          fullName: form.fullName.trim(),
          email: form.email.trim(),
          password: form.password,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(
          data.error ||
            data.message ||
            t('web.createAccount.unableToCreateYourAccount'),
        );
      }
      setVerificationUrl(data.verificationUrl || '');
      setCreated(true);
    } catch (error) {
      const errorMessage =
        error instanceof Error
          ? error.message
          : t('web.createAccount.unableToCreateYourAccount');
      setMessage(errorMessage);
    } finally {
      setLoading(false);
    }
  }

  if (created) {
    return (
      <main className="min-h-screen bg-slate-950 px-4 py-10 text-white">
        <div className="mx-auto max-w-2xl">
          <section className="rounded-none border border-emerald-500/30 bg-slate-900 p-8 text-white shadow-2xl sm:p-10">
            <div className="text-center">
              <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-none bg-emerald-500/15">
                <CheckCircleIcon className="h-9 w-9 text-emerald-400" />
              </div>
              <h1 className="text-2xl font-black">{t('web.createAccount.accountCreated')}</h1>
              <p className="mt-3 text-sm text-slate-400">
                {t('web.createAccount.yourAccountStartsOnThe')}
              </p>
              {verificationUrl ? (
                <a
                  href={verificationUrl}
                  className="mt-4 inline-block text-sm font-bold text-emerald-300 underline">
                  {t('web.createAccount.openVerificationLink')}
                </a>
              ) : null}
            </div>

            <button
              type="button"
              onClick={() => router.push('/login')}
              className="mt-8 w-full rounded-none bg-emerald-500 px-4 py-3 text-xs font-bold text-slate-950 transition hover:bg-emerald-400">
              {t('web.createAccount.continueToLogin')}
            </button>
          </section>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_top,#0f766e,transparent_30%),#020617] px-4 py-8 text-white">
      <div className="mx-auto grid max-w-6xl gap-6 lg:grid-cols-[0.9fr_1.4fr]">
        <aside className="hidden lg:block">
          <section className="sticky top-8 rounded-none border border-white/10 bg-white/10 p-8 text-white backdrop-blur-xl">
            <div className="inline-flex rounded-none bg-emerald-500/20 px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-emerald-200">
              {t('web.createAccount.isaveCloud')}
            </div>
            <h1 className="mt-4 text-3xl font-black leading-tight">
              {t('web.createAccount.secureYourPhoneBeforeIt')}
            </h1>
            <p className="mt-4 text-sm text-slate-300">
              {t('web.createAccount.registerYourDeviceIdentityEnable')}
            </p>

            <div className="mt-8 space-y-4">
              <Feature
                icon={<SmartphoneIcon className="h-5 w-5" />}
                title={t('web.createAccount.deviceVault')}
                text={t('web.createAccount.storeImeiMeidEsnSerial')}
              />
              <Feature
                icon={<MapPinIcon className="h-5 w-5" />}
                title={t('web.createAccount.lostModeReady')}
                text={t('web.createAccount.prepareRealTimeLocationSim')}
              />
              <Feature
                icon={<ShieldCheckIcon className="h-5 w-5" />}
                title={t('web.createAccount.remoteSecurity')}
                text={t('web.createAccount.supportAndroidLockWorkflowsAnd')}
              />
              <Feature
                icon={<LockKeyholeIcon className="h-5 w-5" />}
                title={t('web.createAccount.privacyFirst')}
                text={t('web.createAccount.useEncryption2faConsentControls')}
              />
            </div>
          </section>
        </aside>

        <section className={panelClassName}>
          <div className="p-6 sm:p-8">
            <div className="mb-4">
              <div className="mb-2 flex justify-between text-xs text-slate-400">
                <span>
                  {t('web.createAccount.step')} {step + 1} of {steps.length}
                </span>
                <span>{steps[step]}</span>
              </div>

              <div className="grid grid-cols-6 gap-2">
                {steps.map((stepLabel, stepIndex) => (
                  <div
                    key={stepLabel}
                    className={`h-2 rounded-none transition-all ${
                      stepIndex <= step ? 'bg-emerald-500' : 'bg-slate-800'
                    }`}
                  />
                ))}
              </div>
            </div>

            <h2 className="text-xl font-black">{steps[step]}</h2>
            <p className="mt-2 text-sm text-slate-400">
              {t('web.createAccount.collectOnlyWhatIsNeeded')}
            </p>

            <div className="mt-6 space-y-6">
              {step === 0 ? (
                <div className="grid gap-4 md:grid-cols-2">
                  <Field label={t('web.createAccount.fullLegalName')}>
                    <input
                      type="text"
                      value={form.fullName}
                      onChange={event => update('fullName', event.target.value)}
                      placeholder={t('web.createAccount.fullName')}
                      className={inputClassName}
                      autoComplete="name"
                    />
                  </Field>

                  <Field label={t('web.createAccount.emailAddress')}>
                    <input
                      type="email"
                      value={form.email}
                      onChange={event => update('email', event.target.value)}
                      placeholder="you@example.com"
                      className={inputClassName}
                      autoComplete="email"
                    />
                  </Field>

                  <Field label={t('web.createAccount.phoneNumber')}>
                    <input
                      type="tel"
                      value={form.phone}
                      onChange={event => update('phone', event.target.value)}
                      placeholder="+1 240 000 0000"
                      className={inputClassName}
                      autoComplete="tel"
                    />
                  </Field>

                  <Field label={t('web.createAccount.countryRegion')}>
                    <select
                      value={form.country}
                      onChange={event => update('country', event.target.value)}
                      className={inputClassName}
                      aria-label={t('web.createAccount.countryOrRegion')}
                      title={t('web.createAccount.countryOrRegion')}>
                      {countries.map(option => (
                        <option
                          key={option.value || 'placeholder'}
                          value={option.value}
                          className="bg-slate-950 text-white">
                          {tx(option.label)}
                        </option>
                      ))}
                    </select>
                  </Field>

                  <Field label={t('login.password')}>
                    <SecureInput
                      value={form.password}
                      onChange={value => update('password', value)}
                      visible={showPassword}
                      setVisible={setShowPassword}
                      placeholder={t('web.createAccount.createPassword')}
                    />
                  </Field>

                  <Field label={t('web.createAccount.confirmPassword')}>
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={form.confirmPassword}
                      onChange={event =>
                        update('confirmPassword', event.target.value)
                      }
                      placeholder={t('web.createAccount.confirmPassword')}
                      className={inputClassName}
                      autoComplete="new-password"
                    />
                  </Field>
                </div>
              ) : null}

              {step === 1 ? (
                <div className="space-y-5">
                  <Info
                    icon={<MailIcon className="h-5 w-5" />}
                    title={t('web.createAccount.verifyEmail')}
                    text={`OTP will be sent to ${form.email || 'your email'}.`}
                  />

                  <Field label={t('web.createAccount.emailOtp')}>
                    <input
                      type="text"
                      value={form.emailOtp}
                      onChange={event => update('emailOtp', event.target.value)}
                      placeholder={t('web.createAccount.6DigitCode')}
                      className={inputClassName}
                      maxLength={6}
                      inputMode="numeric"
                    />
                  </Field>

                  <div className="h-px bg-slate-800" />

                  <Info
                    icon={<PhoneIcon className="h-5 w-5" />}
                    title={t('web.createAccount.verifyPhone')}
                    text={`OTP will be sent to ${form.phone || 'your phone'}.`}
                  />

                  <Field label={t('web.createAccount.phoneOtp')}>
                    <input
                      type="text"
                      value={form.phoneOtp}
                      onChange={event => update('phoneOtp', event.target.value)}
                      placeholder={t('web.createAccount.6DigitCode')}
                      className={inputClassName}
                      maxLength={6}
                      inputMode="numeric"
                    />
                  </Field>
                </div>
              ) : null}

              {step === 2 ? (
                <div className="grid gap-4 md:grid-cols-2">
                  <Field label={t('web.createAccount.createSecurityPin')}>
                    <PinInput
                      value={form.pin}
                      onChange={value => update('pin', value)}
                      visible={showPin}
                      setVisible={setShowPin}
                    />
                  </Field>

                  <Field label={t('web.createAccount.confirmPin')}>
                    <input
                      type={showPin ? 'text' : 'password'}
                      inputMode="numeric"
                      maxLength={6}
                      value={form.confirmPin}
                      onChange={event =>
                        update(
                          'confirmPin',
                          event.target.value.replace(/\D/g, ''),
                        )
                      }
                      placeholder={t('web.createAccount.confirmPin')}
                      className={inputClassName}
                    />
                  </Field>

                  <ToggleRow
                    title={t('web.createAccount.enableBiometricUnlock')}
                    description={t('web.createAccount.useFaceIdTouchId')}
                    checked={form.biometricEnabled}
                    onChange={value => update('biometricEnabled', value)}
                  />

                  <ToggleRow
                    title={t('web.createAccount.enable2fa')}
                    description={t('web.createAccount.protectAccountLoginAndRemote')}
                    checked={form.twoFactorEnabled}
                    onChange={value => update('twoFactorEnabled', value)}
                  />

                  <ToggleRow
                    title={t('web.createAccount.trustThisDevice')}
                    description={t('web.createAccount.markThisCurrentPhoneOr')}
                    checked={form.trustedDevice}
                    onChange={value => update('trustedDevice', value)}
                  />
                </div>
              ) : null}

              {step === 3 ? (
                <div className="grid gap-4 md:grid-cols-2">
                  <Field label={t('web.createAccount.deviceNickname')}>
                    <input
                      type="text"
                      value={form.deviceName}
                      onChange={event =>
                        update('deviceName', event.target.value)
                      }
                      placeholder={t('web.createAccount.jerrySIphoneSamsungS24')}
                      className={inputClassName}
                    />
                  </Field>

                  <Field label={t('web.createAccount.deviceType')}>
                    <select
                      value={form.deviceType}
                      onChange={event =>
                        update('deviceType', event.target.value)
                      }
                      className={inputClassName}
                      aria-label={t('web.createAccount.deviceType')}
                      title={t('web.createAccount.deviceType')}>
                      {deviceTypes.map(option => (
                        <option
                          key={option}
                          value={option}
                          className="bg-slate-950 text-white">
                          {option}
                        </option>
                      ))}
                    </select>
                  </Field>

                  <Field label={t('web.createAccount.platform')}>
                    <select
                      value={form.platform}
                      onChange={event => update('platform', event.target.value)}
                      className={inputClassName}
                      aria-label={t('web.createAccount.platform')}
                      title={t('web.createAccount.platform')}>
                      {platforms.map(option => (
                        <option
                          key={option.value || 'placeholder'}
                          value={option.value}
                          className="bg-slate-950 text-white">
                          {tx(option.label)}
                        </option>
                      ))}
                    </select>
                  </Field>

                  <Field label={t('web.createAccount.serialNumber')}>
                    <input
                      type="text"
                      value={form.serialNumber}
                      onChange={event =>
                        update('serialNumber', event.target.value)
                      }
                      placeholder={t('web.createAccount.deviceSerialNumber')}
                      className={inputClassName}
                    />
                  </Field>

                  <Field label={t('web.createAccount.imei')}>
                    <input
                      type="text"
                      value={form.imei}
                      onChange={event => update('imei', event.target.value)}
                      placeholder={t('web.createAccount.optionalAtSignup')}
                      className={inputClassName}
                    />
                  </Field>

                  <Field label={t('web.createAccount.meid')}>
                    <input
                      type="text"
                      value={form.meid}
                      onChange={event => update('meid', event.target.value)}
                      placeholder={t('web.createAccount.optional')}
                      className={inputClassName}
                    />
                  </Field>

                  <Field label={t('web.createAccount.esn')}>
                    <input
                      type="text"
                      value={form.esn}
                      onChange={event => update('esn', event.target.value)}
                      placeholder={t('web.createAccount.optional')}
                      className={inputClassName}
                    />
                  </Field>

                  <div className="rounded-none border border-emerald-500/20 bg-emerald-500/10 p-4 text-xs text-emerald-100 md:col-span-2">
                    {t('web.createAccount.ownershipDocumentsPurchaseReceiptCarrier')}
                  </div>
                </div>
              ) : null}

              {step === 4 ? (
                <div className="grid gap-4 md:grid-cols-2">
                  <Field label={t('web.createAccount.emergencyContactName')}>
                    <input
                      type="text"
                      value={form.emergencyName}
                      onChange={event =>
                        update('emergencyName', event.target.value)
                      }
                      placeholder={t('web.createAccount.trustedContact')}
                      className={inputClassName}
                    />
                  </Field>

                  <Field label={t('web.createAccount.emergencyContactPhone')}>
                    <input
                      type="tel"
                      value={form.emergencyPhone}
                      onChange={event =>
                        update('emergencyPhone', event.target.value)
                      }
                      placeholder="+1 240 000 0000"
                      className={inputClassName}
                    />
                  </Field>

                  <Field label={t('web.createAccount.emergencyContactEmail')}>
                    <input
                      type="email"
                      value={form.emergencyEmail}
                      onChange={event =>
                        update('emergencyEmail', event.target.value)
                      }
                      placeholder="contact@example.com"
                      className={inputClassName}
                    />
                  </Field>

                  <div className="rounded-none border border-blue-500/20 bg-blue-500/10 p-4 text-xs text-blue-100 md:col-span-2">
                    {t('web.createAccount.emergencyContactsCanReceiveRecovery')}
                  </div>
                </div>
              ) : null}

              {step === 5 ? (
                <div className="space-y-4">
                  <Consent
                    checked={form.locationConsent}
                    onChange={value => update('locationConsent', value)}
                    text={t('web.createAccount.iAllowIsaveCloudTo')}
                  />
                  <Consent
                    checked={form.theftAlertConsent}
                    onChange={value => update('theftAlertConsent', value)}
                    text={t('web.createAccount.iAllowTheftAlertsSim')}
                  />
                  <Consent
                    checked={form.remoteLockConsent}
                    onChange={value => update('remoteLockConsent', value)}
                    text={t('web.createAccount.iUnderstandRemoteLockOr')}
                  />
                  <Consent
                    checked={form.backupConsent}
                    onChange={value => update('backupConsent', value)}
                    text={t('web.createAccount.iAllowSecureContactBackup')}
                  />
                  <Consent
                    checked={form.terms}
                    onChange={value => update('terms', value)}
                    text={t('web.createAccount.iAgreeToTheTerms')}
                  />
                  <Consent
                    checked={form.privacy}
                    onChange={value => update('privacy', value)}
                    text={t('web.createAccount.iAgreeToThePrivacy')}
                  />
                  <Consent
                    checked={form.ageConfirm}
                    onChange={value => update('ageConfirm', value)}
                    text={t('web.createAccount.iConfirmThatIAm')}
                  />
                </div>
              ) : null}

              {message ? (
                <p className="rounded-none border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-100">
                  {tx(message)}
                </p>
              ) : null}
            </div>

            <div className="mt-8 flex items-center justify-between pt-4">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => router.push('/login')}
                  disabled={loading}
                  className="inline-flex items-center rounded-none border border-blue-500/60 bg-blue-500/10 px-4 py-3 text-xs font-bold text-blue-100 transition hover:bg-blue-500/20 disabled:cursor-not-allowed disabled:opacity-50">
                  {t('login.signIn')}
                </button>

                <button
                  type="button"
                  onClick={back}
                  disabled={step === 0 || loading}
                  className="inline-flex items-center rounded-none border border-slate-700 bg-transparent px-4 py-3 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50">
                  <ArrowLeftIcon className="mr-2 h-4 w-4" />
                  {t('web.advanced.back')}
                </button>
              </div>

              {step < steps.length - 1 ? (
                <button
                  type="button"
                  onClick={next}
                  disabled={loading}
                  className="inline-flex items-center rounded-none bg-emerald-600 px-4 py-3 text-xs font-bold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50">
                  {t('web.advanced.continue')}
                  <ArrowRightIcon className="ml-2 h-4 w-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    void createAccount();
                  }}
                  disabled={loading}
                  className="inline-flex items-center rounded-none bg-emerald-500 px-4 py-3 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50">
                  {loading ? t('web.createAccount.creating') : t('login.createAccount')}
                  <CheckCircleIcon className="ml-2 h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}): React.JSX.Element {
  const {tx} = useI18n();
  return (
    <div className="space-y-2">
      <label className="text-xs font-semibold text-slate-200">{tx(label)}</label>
      {children}
    </div>
  );
}

function Feature({
  icon,
  title,
  text,
}: {
  icon: React.ReactNode;
  title: string;
  text: string;
}): React.JSX.Element {
  const {tx} = useI18n();
  return (
    <div className="flex gap-4 rounded-none border border-white/10 bg-white/5 p-4">
      <div className="text-emerald-300">{icon}</div>
      <div>
        <h3 className="text-sm font-semibold">{tx(title)}</h3>
        <p className="text-xs text-slate-300">{tx(text)}</p>
      </div>
    </div>
  );
}

function Info({
  icon,
  title,
  text,
}: {
  icon: React.ReactNode;
  title: string;
  text: string;
}): React.JSX.Element {
  const {tx} = useI18n();
  return (
    <div className="flex items-center gap-4 rounded-none border border-slate-800 bg-slate-950 p-4">
      <div className="text-emerald-400">{icon}</div>
      <div>
        <p className="text-sm font-medium">{tx(title)}</p>
        <p className="text-xs text-slate-400">{tx(text)}</p>
      </div>
    </div>
  );
}

function SecureInput({
  value,
  onChange,
  visible,
  setVisible,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  visible: boolean;
  setVisible: (value: boolean) => void;
  placeholder: string;
}): React.JSX.Element {
  const {t, tx} = useI18n();
  return (
    <div className="relative">
      <input
        type={visible ? 'text' : 'password'}
        value={value}
        onChange={event => onChange(event.target.value)}
        placeholder={tx(placeholder)}
        className={`${inputClassName} pr-11`}
      />
      <button
        type="button"
        onClick={() => setVisible(!visible)}
        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 transition hover:text-white"
        aria-label={visible ? t('login.hidePassword') : t('login.showPassword')}>
        {visible ? (
          <EyeOffIcon className="h-5 w-5" />
        ) : (
          <EyeIcon className="h-5 w-5" />
        )}
      </button>
    </div>
  );
}

function PinInput({
  value,
  onChange,
  visible,
  setVisible,
}: {
  value: string;
  onChange: (value: string) => void;
  visible: boolean;
  setVisible: (value: boolean) => void;
}): React.JSX.Element {
  const {t} = useI18n();
  return (
    <div className="relative">
      <input
        type={visible ? 'text' : 'password'}
        inputMode="numeric"
        maxLength={6}
        value={value}
        onChange={event => onChange(event.target.value.replace(/\D/g, ''))}
        placeholder={t('web.createAccount.46DigitPin')}
        className={`${inputClassName} pr-11`}
      />
      <button
        type="button"
        onClick={() => setVisible(!visible)}
        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 transition hover:text-white"
        aria-label={visible ? t('web.createAccount.hidePin') : t('web.createAccount.showPin')}>
        <LockKeyholeIcon className="h-5 w-5" />
      </button>
    </div>
  );
}

function ToggleRow({
  title,
  description,
  checked,
  onChange,
}: {
  title: string;
  description: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}): React.JSX.Element {
  const {tx} = useI18n();
  return (
    <div className="rounded-none border border-slate-800 bg-slate-950 p-4 md:col-span-2">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm font-medium">{tx(title)}</p>
          <p className="text-xs text-slate-400">{tx(description)}</p>
        </div>
        <button
          type="button"
          onClick={() => onChange(!checked)}
          className={`relative inline-flex h-7 w-12 items-center rounded-none transition ${
            checked ? 'bg-emerald-500' : 'bg-slate-700'
          }`}
          aria-label={tx(title)}
          title={tx(title)}>
          <span
            className={`inline-block h-5 w-5 rounded-none bg-white transition ${
              checked ? 'translate-x-6' : 'translate-x-1'
            }`}
          />
        </button>
      </div>
    </div>
  );
}

function Consent({
  checked,
  onChange,
  text,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  text: string;
}): React.JSX.Element {
  const {tx} = useI18n();
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-none border border-slate-800 bg-slate-950 p-4">
      <input
        type="checkbox"
        checked={checked}
        onChange={event => onChange(event.target.checked)}
        className="mt-1 h-4 w-4 rounded-none border-slate-600 bg-slate-900 text-emerald-500 focus:ring-emerald-500"
      />
      <span className="text-xs text-slate-200">{tx(text)}</span>
    </label>
  );
}

function SvgIcon({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true">
      {children}
    </svg>
  );
}

function ArrowLeftIcon({className}: {className?: string}): React.JSX.Element {
  return (
    <SvgIcon className={className}>
      <path d="M19 12H5" />
      <path d="m12 19-7-7 7-7" />
    </SvgIcon>
  );
}

function ArrowRightIcon({className}: {className?: string}): React.JSX.Element {
  return (
    <SvgIcon className={className}>
      <path d="M5 12h14" />
      <path d="m12 5 7 7-7 7" />
    </SvgIcon>
  );
}

function CheckCircleIcon({className}: {className?: string}): React.JSX.Element {
  return (
    <SvgIcon className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="m9 12 2 2 4-4" />
    </SvgIcon>
  );
}

function EyeIcon({className}: {className?: string}): React.JSX.Element {
  return (
    <SvgIcon className={className}>
      <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" />
      <circle cx="12" cy="12" r="3" />
    </SvgIcon>
  );
}

function EyeOffIcon({className}: {className?: string}): React.JSX.Element {
  return (
    <SvgIcon className={className}>
      <path d="m3 3 18 18" />
      <path d="M10.6 10.6A3 3 0 0 0 12 15a3 3 0 0 0 1.4-.4" />
      <path d="M9.4 5.1A10.5 10.5 0 0 1 12 5c6.5 0 10 7 10 7a16 16 0 0 1-4 4.8" />
      <path d="M6.2 6.2C3.8 8 2 12 2 12a16.8 16.8 0 0 0 7.5 5.2" />
    </SvgIcon>
  );
}

function LockKeyholeIcon({className}: {className?: string}): React.JSX.Element {
  return (
    <SvgIcon className={className}>
      <rect x="4" y="11" width="16" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 1 1 8 0v3" />
      <circle cx="12" cy="15" r="1" />
      <path d="M12 16v2" />
    </SvgIcon>
  );
}

function MailIcon({className}: {className?: string}): React.JSX.Element {
  return (
    <SvgIcon className={className}>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m4 7 8 6 8-6" />
    </SvgIcon>
  );
}

function MapPinIcon({className}: {className?: string}): React.JSX.Element {
  return (
    <SvgIcon className={className}>
      <path d="M12 21s6-5.3 6-11a6 6 0 1 0-12 0c0 5.7 6 11 6 11Z" />
      <circle cx="12" cy="10" r="2.5" />
    </SvgIcon>
  );
}

function PhoneIcon({className}: {className?: string}): React.JSX.Element {
  return (
    <SvgIcon className={className}>
      <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1A19.4 19.4 0 0 1 5.2 12.8 19.8 19.8 0 0 1 2.1 4.1 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7l.5 3a2 2 0 0 1-.6 1.8l-1.3 1.3a16 16 0 0 0 6.4 6.4l1.3-1.3a2 2 0 0 1 1.8-.6l3 .5A2 2 0 0 1 22 16.9Z" />
    </SvgIcon>
  );
}

function ShieldCheckIcon({className}: {className?: string}): React.JSX.Element {
  return (
    <SvgIcon className={className}>
      <path d="M12 3 5 6v5c0 5 3.4 8.9 7 10 3.6-1.1 7-5 7-10V6l-7-3Z" />
      <path d="m9.5 12 1.8 1.8 3.7-3.8" />
    </SvgIcon>
  );
}

function SmartphoneIcon({className}: {className?: string}): React.JSX.Element {
  return (
    <SvgIcon className={className}>
      <rect x="7" y="2" width="10" height="20" rx="2" />
      <path d="M11 18h2" />
    </SvgIcon>
  );
}
