import React, {useEffect, useState} from 'react';
import {Alert, Pressable, StyleSheet, Text, type TextInputProps, View} from 'react-native';
import {Controller, useForm, type FieldErrors} from 'react-hook-form';
import {zodResolver} from '@hookform/resolvers/zod';
import {Ionicons} from '@expo/vector-icons';

import {AuthScreenShell} from '../components/AuthScreenShell';
import {AuthTextField} from '../components/AuthTextField';
import {PrimaryAuthButton} from '../components/PrimaryAuthButton';
import {PasswordStrength} from '../components/PasswordStrength';
import {
  registrationConsents,
  registrationDefaultValues,
  registrationFieldGroups,
  REGISTRATION_CITY_FALLBACKS,
  REGISTRATION_COUNTRIES,
  REGISTRATION_DIALING_CODES,
  REGISTRATION_LANGUAGES,
  REGISTRATION_STATE_FALLBACKS,
  type RegistrationField,
  type RegistrationTextFieldName,
} from '@isavecloud/shared';
import {createAccountSchema, type CreateAccountFormValues} from '../validation/auth.schemas';
import {register, type RegisterResult} from '../auth.service';
import {useI18n} from '../../../i18n/I18nProvider';
import {RegistrationChoiceField} from '../components/RegistrationChoiceField';
import {RegistrationDateField} from '../components/RegistrationDateField';
import {loadRegistrationLocations} from '../registrationLocations';

type Props = {
  onBack: () => void;
  onRegistered: (result: RegisterResult) => void;
  onSignIn: () => void;
};

type TextFieldName = RegistrationTextFieldName;

type FieldConfig = {
  name: TextFieldName;
  label: string;
  placeholder: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  keyboardType?: TextInputProps['keyboardType'];
  autoCapitalize?: TextInputProps['autoCapitalize'];
};

// Field names, labels and order come from @isavecloud/shared so the web form matches.
const fieldIcons: Partial<Record<TextFieldName, FieldConfig['icon']>> = {
  firstName: 'person-outline', middleName: 'person-outline', lastName: 'person-outline',
  displayName: 'happy-outline', dateOfBirth: 'calendar-outline', gender: 'people-outline',
  country: 'globe-outline', stateProvince: 'map-outline', city: 'business-outline',
  preferredLanguage: 'language-outline', timeZone: 'time-outline',
  email: 'mail-outline', confirmEmail: 'mail-outline', secondaryEmail: 'mail-outline',
  countryCode: 'call-outline', secondaryPhone: 'call-outline',
  mobileNumber: 'phone-portrait-outline', confirmMobileNumber: 'phone-portrait-outline',
};

const keyboardTypes = {
  date: 'numbers-and-punctuation',
  email: 'email-address',
  phone: 'phone-pad',
} as const;

function toFieldConfig(field: RegistrationField): FieldConfig {
  return {
    name: field.name,
    label: field.label,
    placeholder: field.placeholder,
    icon: fieldIcons[field.name] ?? 'person-outline',
    keyboardType: field.input ? keyboardTypes[field.input] : undefined,
    autoCapitalize: field.input === 'email' ? 'none' : undefined,
  };
}

const identityFields = registrationFieldGroups.identity.map(toFieldConfig);
const contactFields = registrationFieldGroups.contact.map(toFieldConfig);

const stepFields: TextFieldName[][] = [
  identityFields.map(field => field.name),
  contactFields.map(field => field.name),
];

const defaultValues = registrationDefaultValues;

export default function CreateAccountScreen({onBack, onRegistered, onSignIn}: Props): React.JSX.Element {
  const {t, tx} = useI18n();
  const [step, setStep] = useState(0);
  const [passwordValue, setPasswordValue] = useState('');
  const [stateOptions, setStateOptions] = useState<string[]>([]);
  const [cityOptions, setCityOptions] = useState<string[]>([]);
  const [locationsLoading, setLocationsLoading] = useState(false);
  const [locationsError, setLocationsError] = useState('');
  const [manualState, setManualState] = useState(false);
  const [manualCity, setManualCity] = useState(false);
  const {
    control,
    handleSubmit,
    trigger,
    setValue,
    watch,
    formState: {errors, isSubmitting},
  } = useForm<CreateAccountFormValues>({resolver: zodResolver(createAccountSchema), defaultValues});
  const selectedCountry = watch('country');
  const selectedDialingCode = watch('countryCode');

  useEffect(() => {
    let active = true;
    const country = REGISTRATION_COUNTRIES.find(item => item.name === selectedCountry);
    setValue('countryCode', country ? REGISTRATION_DIALING_CODES[country.code] || '' : '', {shouldValidate: false});
    setValue('stateProvince', '', {shouldValidate: false});
    setValue('city', '', {shouldValidate: false});
    setStateOptions([]);
    setCityOptions([]);
    setManualState(false);
    setManualCity(false);
    setLocationsError('');
    if (!selectedCountry || !country) return () => { active = false; };

    setLocationsLoading(true);
    void loadRegistrationLocations(selectedCountry, country.code)
      .then(result => {
        if (!active) return;
        setStateOptions(result.stateProvinces.length ? result.stateProvinces : REGISTRATION_STATE_FALLBACKS[selectedCountry] || []);
        setCityOptions(result.cities.length ? result.cities : REGISTRATION_CITY_FALLBACKS[selectedCountry] || []);
      })
      .catch(error => {
        if (!active) return;
        setStateOptions(REGISTRATION_STATE_FALLBACKS[selectedCountry] || []);
        setCityOptions(REGISTRATION_CITY_FALLBACKS[selectedCountry] || []);
        setLocationsError(error instanceof Error ? error.message : 'Location choices are temporarily unavailable.');
      })
      .finally(() => { if (active) setLocationsLoading(false); });
    return () => { active = false; };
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
    try {
      const result = await register(values);
      onRegistered(result);
    } catch (error) {
      Alert.alert(t('m.createAccountScreen.unableToCreateAccount'), error instanceof Error ? error.message : t('m.createAccountScreen.pleaseTryAgain'));
    }
  }

  function renderFields(fields: FieldConfig[]) {
    return fields.map(field => (
      <Controller
        key={field.name}
        control={control}
        name={field.name}
        render={({field: {value, onChange, onBlur}}) => (
          field.name === 'dateOfBirth' ? (
            <RegistrationDateField label={tx(field.label)} icon={field.icon} placeholder={tx(field.placeholder)} value={value ?? ''} onSelect={onChange} error={errors[field.name]?.message} />
          ) : field.name === 'gender' || field.name === 'country' || field.name === 'preferredLanguage' ? (
            <RegistrationChoiceField
              label={tx(field.label)} icon={field.icon} placeholder={tx(field.placeholder)} value={value ?? ''} error={errors[field.name]?.message}
              options={field.name === 'gender' ? ['Male', 'Female'] : field.name === 'country' ? REGISTRATION_COUNTRIES.map(item => item.name) : REGISTRATION_LANGUAGES}
              onSelect={onChange}
            />
          ) : field.name === 'stateProvince' || field.name === 'city' ? (() => {
            const isState = field.name === 'stateProvince';
            const manual = isState ? manualState : manualCity;
            const options = isState ? stateOptions : cityOptions;
            const setManual = isState ? setManualState : setManualCity;
            if (manual || (!locationsLoading && Boolean(selectedCountry) && options.length === 0)) {
              return <AuthTextField label={tx(field.label)} icon={field.icon} placeholder={isState ? 'Enter your state or province' : 'Enter your city'} value={value ?? ''} onChangeText={onChange} onBlur={onBlur} error={errors[field.name]?.message} autoCorrect={false} />;
            }
            return <RegistrationChoiceField
              label={tx(field.label)} icon={field.icon} placeholder={locationsLoading ? 'Loading location choices…' : selectedCountry ? tx(field.placeholder) : 'Select a country first'}
              value={value ?? ''} options={options} error={errors[field.name]?.message} disabled={!selectedCountry || locationsLoading} allowManual
              onSelect={option => { if (option === '__manual__') { setManual(true); onChange(''); } else { setManual(false); onChange(option); } }}
            />;
          })() : field.name === 'countryCode' ? (
            <AuthTextField label={tx(field.label)} icon={field.icon} placeholder="Select a country first" value={selectedDialingCode || ''} editable={false} onBlur={onBlur} error={errors[field.name]?.message} style={{color: '#526782'}} />
          ) : (
            <AuthTextField
              label={tx(field.label)} icon={field.icon} placeholder={tx(field.placeholder)} value={value ?? ''}
              onChangeText={onChange} onBlur={onBlur} error={errors[field.name]?.message} keyboardType={field.keyboardType}
              autoCapitalize={field.autoCapitalize} autoCorrect={false}
            />
          )
        )}
      />
    ));
  }

  function renderConsent(
    name: 'acceptTerms' | 'acceptPrivacy' | 'acceptRecoveryLimitations' | 'consentEncryptedStorage' | 'productUpdates',
    label: string,
  ) {
    return (
      <Controller
        control={control}
        name={name}
        render={({field: {value, onChange}}) => (
          <View>
            <Pressable onPress={() => onChange(!value)} style={styles.consentRow}>
              <View style={[styles.checkbox, value && styles.checkboxActive]}>
                {value ? <Ionicons name="checkmark" size={16} color="#FFFFFF" /> : null}
              </View>
              <Text style={styles.consentText}>{tx(label)}</Text>
            </Pressable>
            {errors[name]?.message ? <Text style={styles.errorText}>{tx(errors[name]?.message)}</Text> : null}
          </View>
        )}
      />
    );
  }

  const titles = [t('m.createAccountScreen.createYourAccount'), 'Contact information', 'Secure login'];
  const subtitles = [
    t('m.createAccountScreen.tellUsWhoOwnsThis'),
    t('m.createAccountScreen.addVerifiedWaysForIsavecloud'),
    t('m.createAccountScreen.chooseStrongCredentialsAndReview'),
  ];

  return (
    <AuthScreenShell
      title={titles[step] ?? t('m.createAccountScreen.createYourAccount')}
      subtitle={subtitles[step] ?? t('m.createAccountScreen.tellUsWhoOwnsThis')}
      icon={step === 0 ? 'person-add-outline' : step === 1 ? 'call-outline' : 'shield-checkmark-outline'}
      onBack={step === 0 ? onBack : () => setStep(current => current - 1)}>
      <View style={styles.progressRow}>
        {[0, 1, 2].map(item => (
          <View key={item} style={[styles.progressBar, item <= step && styles.progressBarActive]} />
        ))}
      </View>
      <Text style={styles.stepLabel}>{t('web.createAccount.step')} {step + 1} {t('m.createAccountScreen.of3')}</Text>

      {step === 0 ? renderFields(identityFields) : null}
      {step === 0 && locationsError ? <Text style={styles.locationNotice}>{locationsError} You can enter the state/province and city manually.</Text> : null}
      {step === 1 ? renderFields(contactFields) : null}
      {step === 2 ? (
        <>
          {renderFields([
            {name: 'username', label: t('m.createAccountScreen.username'), placeholder: t('web.createAccount.optional'), icon: 'at-outline', autoCapitalize: 'none'},
          ])}
          <Controller
            control={control}
            name="password"
            render={({field: {value, onChange, onBlur}}) => (
              <AuthTextField
                label={t('m.createAccountScreen.password')}
                icon="lock-closed-outline"
                placeholder={t('m.createAccountScreen.atLeast12Characters')}
                value={value}
                onChangeText={text => {
                  onChange(text);
                  setPasswordValue(text);
                }}
                onBlur={onBlur}
                error={errors.password?.message}
                autoCapitalize="none"
                isPassword
              />
            )}
          />
          <PasswordStrength password={passwordValue} />
          <Controller
            control={control}
            name="confirmPassword"
            render={({field: {value, onChange, onBlur}}) => (
              <AuthTextField
                label={t('m.createAccountScreen.confirmPassword')}
                icon="shield-checkmark-outline"
                placeholder={t('m.createAccountScreen.reEnterYourPassword')}
                value={value}
                onChangeText={onChange}
                onBlur={onBlur}
                error={errors.confirmPassword?.message}
                autoCapitalize="none"
                isPassword
              />
            )}
          />

          <Text style={styles.sectionTitle}>{t('m.createAccountScreen.privacyLegal')}</Text>
          {registrationConsents.map(consent => (
            <React.Fragment key={consent.name}>{renderConsent(consent.name, consent.label)}</React.Fragment>
          ))}
          {renderConsent('productUpdates', t('m.createAccountScreen.sendMeOptionalProductUpdates'))}
        </>
      ) : null}

      {step < 2 ? (
        <PrimaryAuthButton title={t('web.advanced.continue')} icon="arrow-forward" onPress={() => void continueToNextStep()} />
      ) : (
        <PrimaryAuthButton
          title={t('login.createAccount')}
          icon="person-add-outline"
          loading={isSubmitting}
          onPress={handleSubmit(onSubmit, onInvalid)}
        />
      )}

      <Pressable onPress={onSignIn} style={styles.signInLink}>
        <Text style={styles.signInText}>
          {t('m.createAccountScreen.alreadyHaveAnAccount')} <Text style={styles.signInStrong}>{t('m.createAccountScreen.signIn')}</Text>
        </Text>
      </Pressable>
    </AuthScreenShell>
  );
}

const styles = StyleSheet.create({
  progressRow: {flexDirection: 'row', gap: 7, marginBottom: 8},
  progressBar: {flex: 1, height: 5, borderRadius: 3, backgroundColor: '#E3E9F2'},
  progressBarActive: {backgroundColor: '#2878FF'},
  stepLabel: {marginBottom: 20, color: '#74839A', fontSize: 12, fontWeight: '700', textAlign: 'right'},
  sectionTitle: {marginTop: 4, marginBottom: 12, color: '#17355E', fontSize: 17, fontWeight: '900'},
  consentRow: {marginBottom: 10, flexDirection: 'row', alignItems: 'flex-start'},
  checkbox: {
    width: 22, height: 22, marginTop: 1, marginRight: 11, borderWidth: 1.5, borderColor: '#BCC8D8',
    borderRadius: 7, alignItems: 'center', justifyContent: 'center',
  },
  checkboxActive: {borderColor: '#2878FF', backgroundColor: '#2878FF'},
  consentText: {flex: 1, color: '#61718A', fontSize: 13, lineHeight: 19},
  errorText: {marginTop: -5, marginBottom: 10, marginLeft: 33, color: '#DF4B4B', fontSize: 12, fontWeight: '600'},
  signInLink: {marginTop: 20, alignItems: 'center'},
  locationNotice: {marginTop: -6, marginBottom: 12, color: '#B45309', fontSize: 12, lineHeight: 17},
  signInText: {color: '#6D7C93', fontSize: 14},
  signInStrong: {color: '#1760E8', fontWeight: '800'},
});
