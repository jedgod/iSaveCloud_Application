import React from 'react';
import {Alert, StyleSheet, Text} from 'react-native';
import {Controller, useForm} from 'react-hook-form';
import {zodResolver} from '@hookform/resolvers/zod';
import {z} from 'zod';

import {OnboardingShell} from '../components/OnboardingShell';
import {SecurePinInput} from '../components/SecurePinInput';
import {PrimaryAuthButton} from '../../auth/components/PrimaryAuthButton';
import {createRecoveryPin} from '../onboarding.service';
import {useI18n} from '../../../i18n/I18nProvider';

const recoveryPinSchema = z
  .object({
    pin: z
      .string()
      .regex(/^\d{6}$/, 'Enter a 6-digit recovery PIN.')
      .refine(value => !/^(\d)\1{5}$/.test(value), 'Avoid repeating the same digit.')
      .refine(value => !['123456', '654321', '111111', '000000', '121212'].includes(value), 'Choose a less predictable PIN.'),
    confirmPin: z.string(),
  })
  .refine(data => data.pin === data.confirmPin, {path: ['confirmPin'], message: 'Recovery PINs do not match.'});

type FormValues = z.infer<typeof recoveryPinSchema>;

type Props = {token: string; onDone: () => void};

export default function RecoveryPinScreen({token, onDone}: Props): React.JSX.Element {
  const {t} = useI18n();
  const {
    control,
    handleSubmit,
    formState: {errors, isSubmitting},
  } = useForm<FormValues>({resolver: zodResolver(recoveryPinSchema), defaultValues: {pin: '', confirmPin: ''}});

  async function onSubmit(values: FormValues) {
    try {
      await createRecoveryPin(token, values.pin);
      onDone();
    } catch (error) {
      Alert.alert(t('m.recoveryPinScreen.unableToSavePin'), error instanceof Error ? error.message : t('m.createAccountScreen.pleaseTryAgain'));
    }
  }

  return (
    <OnboardingShell
      step={1}
      title={t('m.recoveryPinScreen.createYourRecoveryPin')}
      subtitle={t('m.recoveryPinScreen.thisPinProtectsSensitiveRecovery')}
      icon="keypad-outline">
      <Text style={styles.label}>{t('m.recoveryPinScreen.6DigitRecoveryPin')}</Text>

      <Controller
        control={control}
        name="pin"
        render={({field: {value, onChange}}) => <SecurePinInput value={value} onChange={onChange} error={errors.pin?.message} autoFocus />}
      />

      <Text style={[styles.label, styles.confirmLabel]}>{t('m.recoveryPinScreen.confirmRecoveryPin')}</Text>

      <Controller
        control={control}
        name="confirmPin"
        render={({field: {value, onChange}}) => (
          <SecurePinInput value={value} onChange={onChange} error={errors.confirmPin?.message} />
        )}
      />

      <Text style={styles.note}>{t('m.recoveryPinScreen.isavecloudNeverStoresThisPin')}</Text>

      <PrimaryAuthButton title={t('m.recoveryPinScreen.saveRecoveryPin')} icon="shield-checkmark-outline" loading={isSubmitting} onPress={handleSubmit(onSubmit)} />
    </OnboardingShell>
  );
}

const styles = StyleSheet.create({
  label: {marginBottom: 11, color: '#17355E', fontSize: 14, fontWeight: '900'},
  confirmLabel: {marginTop: 25},
  note: {marginTop: 18, marginBottom: 14, color: '#718097', fontSize: 12, lineHeight: 18, textAlign: 'center'},
});
