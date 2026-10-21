'use client';

import {useEffect, useState} from 'react';
import type {RegistrationProfile} from '@isavecloud/shared-contracts';
import {AppShell} from '@/components/app-shell';
import {getRegistrationProfile, updateRegistrationProfile} from '@/lib/registration-profile.api';
import {useI18n} from '@/components/i18n-provider';

const fields = [
  ['firstName', 'First Name'], ['middleName', 'Middle Name'], ['lastName', 'Last Name'],
  ['displayName', 'Display Name'], ['dateOfBirth', 'Date of Birth'], ['country', 'Country'],
  ['stateOrProvince', 'State / Province'], ['city', 'City'], ['preferredLanguage', 'Preferred Language'],
  ['timeZone', 'Time Zone'], ['mobileNumber', 'Mobile Number'], ['secondaryEmail', 'Secondary Email'],
] as const;

export default function RegistrationProfilePage() {
  const {t} = useI18n();
  const [profile, setProfile] = useState<RegistrationProfile | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    void getRegistrationProfile().then(setProfile).catch(reason => setMessage(reason instanceof Error ? reason.message : t('web.profile.unableToLoadProfile')));
  }, []);

  async function save() {
    if (!profile) return;
    setSaving(true);
    setMessage('');
    try {
      setProfile(await updateRegistrationProfile(profile));
      setMessage(t('web.profile.registrationProfileSaved'));
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : t('web.profile.unableToSaveProfile'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <AppShell>
      <main className="mx-auto max-w-4xl space-y-6 p-4 text-white md:p-8">
        <header>
          <h1 className="text-2xl font-bold">{t('web.profile.registrationProfile')}</h1>
          <p className="mt-1 text-sm text-slate-400">{t('web.profile.theIdentityAndContactDetails')}</p>
        </header>
        {!profile ? <p className="text-sm text-slate-400">{message || t('web.profile.loadingProfile')}</p> : (
          <section className="grid gap-4 rounded-lg border border-slate-700 bg-slate-900 p-5 sm:grid-cols-2">
            {fields.map(([key, label]) => (
              <label key={key} className="grid gap-2 text-sm">
                <span className="font-semibold text-slate-300">{label}</span>
                <input
                  value={profile[key] == null ? '' : String(profile[key])}
                  onChange={event => setProfile({...profile, [key]: event.target.value})}
                  className="h-11 rounded-lg border border-slate-700 bg-slate-950 px-3 outline-none focus:border-cyan-400"
                />
              </label>
            ))}
            <div className="sm:col-span-2 flex flex-wrap gap-4 text-sm text-slate-300">
              <span>{t('web.profile.emailVerified')} {profile.emailVerified ? t('web.profile.yes') : t('web.profile.no')}</span>
              <span>{t('web.profile.phoneVerified')} {profile.phoneVerified ? t('web.profile.yes') : t('web.profile.no')}</span>
            </div>
            {message ? <p className="sm:col-span-2 text-sm text-cyan-200">{message}</p> : null}
            <button type="button" onClick={() => void save()} disabled={saving} className="h-11 rounded-lg bg-cyan-400 px-4 font-bold text-slate-950 disabled:opacity-50">
              {saving ? t('web.profile.saving') : t('web.settings.saveProfile')}
            </button>
          </section>
        )}
      </main>
    </AppShell>
  );
}