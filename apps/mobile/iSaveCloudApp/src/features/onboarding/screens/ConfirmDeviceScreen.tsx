import React from 'react';
import {Alert, Pressable, StyleSheet, Text, View} from 'react-native';
import {Controller, useForm} from 'react-hook-form';
import {zodResolver} from '@hookform/resolvers/zod';
import {Ionicons} from '@expo/vector-icons';
import {z} from 'zod';

import {OnboardingShell} from '../components/OnboardingShell';
import {DeviceSummaryCard} from '../components/DeviceSummaryCard';
import {AuthTextField} from '../../auth/components/AuthTextField';
import {PrimaryAuthButton} from '../../auth/components/PrimaryAuthButton';
import {registerFirstDevice} from '../onboarding.service';
import type {DetectedDevice, RegisteredDevice} from '../onboarding.types';
import {useI18n} from '../../../i18n/I18nProvider';

const confirmDeviceSchema = z.object({
  displayName: z.string().trim().min(2, 'Enter a device name.').max(60, 'Device name is too long.'),
  ownershipConfirmed: z
    .boolean()
    .refine(value => value === true, {message: 'Confirm that you own or are authorized to register this device.'}),
  trustedDevice: z.boolean(),
});

type FormValues = z.infer<typeof confirmDeviceSchema>;

type Props = {
  token: string;
  detectedDevice: DetectedDevice;
  onDone: (device: RegisteredDevice) => void;
};

export default function ConfirmDeviceScreen({token, detectedDevice, onDone}: Props): React.JSX.Element {
  const {t, tx} = useI18n();
  const {
    control,
    handleSubmit,
    setValue,
    watch,
    formState: {errors, isSubmitting},
  } = useForm<FormValues>({
    resolver: zodResolver(confirmDeviceSchema),
    defaultValues: {displayName: detectedDevice.deviceName || 'My Phone', ownershipConfirmed: false, trustedDevice: true},
  });

  const ownershipConfirmed = watch('ownershipConfirmed');
  const trustedDevice = watch('trustedDevice');

  async function onSubmit(values: FormValues) {
    try {
      const registered = await registerFirstDevice(token, {
        detectedDevice,
        displayName: values.displayName,
        trustedDevice: values.trustedDevice,
      });
      onDone(registered);
    } catch (error) {
      Alert.alert(t('m.confirmDeviceScreen.registrationFailed'), error instanceof Error ? error.message : t('m.createAccountScreen.pleaseTryAgain'));
    }
  }

  return (
    <OnboardingShell
      step={5}
      title={t('m.confirmDeviceScreen.confirmDeviceOwnership')}
      subtitle={t('m.confirmDeviceScreen.nameThisDeviceAndConfirm')}
      icon="shield-checkmark-outline">
      <DeviceSummaryCard device={detectedDevice} />

      <View style={styles.field}>
        <Controller
          control={control}
          name="displayName"
          render={({field: {value, onChange, onBlur}}) => (
            <AuthTextField
              label={t('m.confirmDeviceScreen.deviceDisplayName')}
              icon="phone-portrait-outline"
              placeholder={t('m.confirmDeviceScreen.exampleJerrySIphone')}
              value={value}
              onChangeText={onChange}
              onBlur={onBlur}
              error={errors.displayName?.message}
            />
          )}
        />
      </View>

      <Pressable onPress={() => setValue('ownershipConfirmed', !ownershipConfirmed, {shouldValidate: true})} style={styles.checkRow}>
        <View style={[styles.checkbox, ownershipConfirmed && styles.checkboxActive]}>
          {ownershipConfirmed ? <Ionicons name="checkmark" size={16} color="#FFFFFF" /> : null}
        </View>

        <Text style={styles.checkText}>{t('m.confirmDeviceScreen.iOwnThisDeviceOr')}</Text>
      </Pressable>

      {errors.ownershipConfirmed?.message ? <Text style={styles.error}>{tx(errors.ownershipConfirmed.message)}</Text> : null}

      <Pressable onPress={() => setValue('trustedDevice', !trustedDevice)} style={styles.trustedCard}>
        <View style={styles.trustedIcon}>
          <Ionicons name="shield-checkmark" size={23} color="#2878FF" />
        </View>

        <View style={styles.trustedCopy}>
          <Text style={styles.trustedTitle}>{t('m.confirmDeviceScreen.makeThisATrustedDevice')}</Text>
          <Text style={styles.trustedText}>{t('m.confirmDeviceScreen.trustedDevicesCanApproveSensitive')}</Text>
        </View>

        <Ionicons name={trustedDevice ? 'toggle' : 'toggle-outline'} size={36} color={trustedDevice ? '#2878FF' : '#9AA6B7'} />
      </Pressable>

      <PrimaryAuthButton title={t('nav.registerDevice')} icon="add-circle-outline" loading={isSubmitting} onPress={handleSubmit(onSubmit)} />
    </OnboardingShell>
  );
}

const styles = StyleSheet.create({
  field: {marginTop: 20},
  checkRow: {flexDirection: 'row', alignItems: 'flex-start'},
  checkbox: {width: 22, height: 22, marginRight: 11, borderRadius: 7, borderWidth: 1.5, borderColor: '#BBC7D8', alignItems: 'center', justifyContent: 'center'},
  checkboxActive: {borderColor: '#2878FF', backgroundColor: '#2878FF'},
  checkText: {flex: 1, color: '#62728A', fontSize: 12.5, lineHeight: 18},
  error: {marginTop: 7, color: '#DF4B4B', fontSize: 12, fontWeight: '600'},
  trustedCard: {marginVertical: 18, padding: 14, flexDirection: 'row', alignItems: 'center', borderRadius: 19, backgroundColor: '#F0F6FF', borderWidth: 1, borderColor: '#D6E4F8'},
  trustedIcon: {width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF'},
  trustedCopy: {flex: 1, marginHorizontal: 12},
  trustedTitle: {color: '#17355E', fontSize: 13.5, fontWeight: '900'},
  trustedText: {marginTop: 4, color: '#718097', fontSize: 11, lineHeight: 15},
});
