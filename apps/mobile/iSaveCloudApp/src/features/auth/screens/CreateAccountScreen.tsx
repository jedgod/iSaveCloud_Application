import React, {useState} from 'react';
import {Alert, Pressable, StyleSheet, Text, type TextInputProps, View} from 'react-native';
import {Controller, useForm} from 'react-hook-form';
import {zodResolver} from '@hookform/resolvers/zod';
import {Ionicons} from '@expo/vector-icons';

import {AuthScreenShell} from '../components/AuthScreenShell';
import {AuthTextField} from '../components/AuthTextField';
import {PrimaryAuthButton} from '../components/PrimaryAuthButton';
import {PasswordStrength} from '../components/PasswordStrength';
import {createAccountSchema, type CreateAccountFormValues} from '../validation/auth.schemas';
import {register, type RegisterResult} from '../auth.service';
import {useI18n} from '../../../i18n/I18nProvider';

type Props = {
  onBack: () => void;
  onRegistered: (result: RegisterResult) => void;
  onSignIn: () => void;
};

type TextFieldName = Exclude<
  keyof CreateAccountFormValues,
  | 'acceptTerms'
  | 'acceptPrivacy'
  | 'acceptRecoveryLimitations'
  | 'consentEncryptedStorage'
  | 'productUpdates'
>;

type FieldConfig = {
  name: TextFieldName;
  label: string;
  placeholder: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  keyboardType?: TextInputProps['keyboardType'];
  autoCapitalize?: TextInputProps['autoCapitalize'];
};

const identityFields: FieldConfig[] = [
  {name: 'firstName', label: 'First Name *', placeholder: 'Enter your first name', icon: 'person-outline'},
  {name: 'middleName', label: 'Middle Name', placeholder: 'Optional', icon: 'person-outline'},
  {name: 'lastName', label: 'Last Name *', placeholder: 'Enter your last name', icon: 'person-outline'},
  {name: 'displayName', label: 'Preferred Display Name', placeholder: 'Optional', icon: 'happy-outline'},
  {name: 'dateOfBirth', label: 'Date of Birth *', placeholder: 'YYYY-MM-DD', icon: 'calendar-outline', keyboardType: 'numbers-and-punctuation'},
  {name: 'gender', label: 'Gender', placeholder: 'Optional', icon: 'people-outline'},
  {name: 'country', label: 'Country *', placeholder: 'Enter your country', icon: 'globe-outline'},
  {name: 'stateProvince', label: 'State / Province *', placeholder: 'Enter your state or province', icon: 'map-outline'},
  {name: 'city', label: 'City *', placeholder: 'Enter your city', icon: 'business-outline'},
  {name: 'preferredLanguage', label: 'Preferred Language *', placeholder: 'e.g. English', icon: 'language-outline'},
  {name: 'timeZone', label: 'Time Zone *', placeholder: 'e.g. America/New_York', icon: 'time-outline'},
];

const contactFields: FieldConfig[] = [
  {name: 'email', label: 'Email Address *', placeholder: 'Enter your email', icon: 'mail-outline', keyboardType: 'email-address', autoCapitalize: 'none'},
  {name: 'confirmEmail', label: 'Confirm Email *', placeholder: 'Re-enter your email', icon: 'mail-outline', keyboardType: 'email-address', autoCapitalize: 'none'},
  {name: 'countryCode', label: 'Country Code *', placeholder: 'e.g. +1', icon: 'call-outline', keyboardType: 'phone-pad'},
  {name: 'mobileNumber', label: 'Mobile Number *', placeholder: 'Digits only', icon: 'phone-portrait-outline', keyboardType: 'phone-pad'},
  {name: 'confirmMobileNumber', label: 'Confirm Mobile Number *', placeholder: 'Re-enter your number', icon: 'phone-portrait-outline', keyboardType: 'phone-pad'},
  {name: 'secondaryEmail', label: 'Secondary Email', placeholder: 'Optional', icon: 'mail-outline', keyboardType: 'email-address', autoCapitalize: 'none'},
  {name: 'secondaryPhone', label: 'Secondary Phone', placeholder: 'Optional', icon: 'call-outline', keyboardType: 'phone-pad'},
];

const stepFields: TextFieldName[][] = [
  identityFields.map(field => field.name),
  contactFields.map(field => field.name),
];

const defaultValues: CreateAccountFormValues = {
  firstName: '', middleName: '', lastName: '', displayName: '', dateOfBirth: '', gender: '',
  country: '', stateProvince: '', city: '', preferredLanguage: '', timeZone: '',
  email: '', confirmEmail: '', countryCode: '', mobileNumber: '', confirmMobileNumber: '',
  secondaryEmail: '', secondaryPhone: '', username: '', password: '', confirmPassword: '',
  acceptTerms: false, acceptPrivacy: false, acceptRecoveryLimitations: false,
  consentEncryptedStorage: false, productUpdates: false,
};

export default function CreateAccountScreen({onBack, onRegistered, onSignIn}: Props): React.JSX.Element {
  const {t, tx} = useI18n();
  const [step, setStep] = useState(0);
  const [passwordValue, setPasswordValue] = useState('');
  const {
    control,
    handleSubmit,
    trigger,
    formState: {errors, isSubmitting},
  } = useForm<CreateAccountFormValues>({resolver: zodResolver(createAccountSchema), defaultValues});

  async function continueToNextStep() {
    const valid = await trigger(stepFields[step]);
    if (valid) setStep(current => current + 1);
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
          <AuthTextField
            label={tx(field.label)}
            icon={field.icon}
            placeholder={tx(field.placeholder)}
            value={value ?? ''}
            onChangeText={onChange}
            onBlur={onBlur}
            error={errors[field.name]?.message}
            keyboardType={field.keyboardType}
            autoCapitalize={field.autoCapitalize}
            autoCorrect={false}
          />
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
          {renderConsent('acceptTerms', 'I accept the Terms of Service. *')}
          {renderConsent('acceptPrivacy', 'I accept the Privacy Policy. *')}
          {renderConsent('acceptRecoveryLimitations', 'I accept the recovery limitations. *')}
          {renderConsent('consentEncryptedStorage', 'I consent to encrypted storage. *')}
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
          onPress={handleSubmit(onSubmit)}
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
  signInText: {color: '#6D7C93', fontSize: 14},
  signInStrong: {color: '#1760E8', fontWeight: '800'},
});
