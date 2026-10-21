import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {Ionicons} from '@expo/vector-icons';
import {LinearGradient} from 'expo-linear-gradient';

import {OnboardingShell} from '../components/OnboardingShell';
import type {RegisteredDevice} from '../onboarding.types';
import {useI18n} from '../../../i18n/I18nProvider';

type Props = {registeredDevice: RegisteredDevice | null; onOpenDashboard: () => void};

export default function CompleteScreen({registeredDevice, onOpenDashboard}: Props): React.JSX.Element {
  const {t} = useI18n();
  return (
    <OnboardingShell
      step={7}
      title={t('m.completeScreen.yourProtectionIsReady')}
      subtitle={t('m.completeScreen.yourAccountAndFirstDevice')}
      icon="checkmark-circle-outline">
      <View style={styles.successIcon}>
        <LinearGradient colors={['#1BC974', '#0CA75B']} style={styles.successGradient}>
          <Ionicons name="checkmark" size={44} color="#FFFFFF" />
        </LinearGradient>
      </View>

      <Text style={styles.successTitle}>{t('web.devices.deviceRegisteredSuccessfully')}</Text>

      <Text style={styles.successText}>
        {registeredDevice?.displayName ?? 'Your device'} {t('m.completeScreen.isNowConnectedAndReady')}
      </Text>

      {registeredDevice?.uniqueDeviceId ? (
        <View style={styles.deviceIdCard}>
          <Text style={styles.deviceIdLabel}>{t('m.completeScreen.isavecloudDeviceId')}</Text>
          <Text selectable style={styles.deviceId}>
            {registeredDevice.uniqueDeviceId}
          </Text>
        </View>
      ) : null}

      <Pressable onPress={onOpenDashboard} style={styles.dashboardButton}>
        <LinearGradient colors={['#377BFF', '#1658EE']} style={styles.dashboardGradient}>
          <Text style={styles.dashboardText}>{t('m.completeScreen.openIsavecloudDashboard')}</Text>
          <Ionicons name="arrow-forward" size={20} color="#FFFFFF" />
        </LinearGradient>
      </Pressable>
    </OnboardingShell>
  );
}

const styles = StyleSheet.create({
  successIcon: {alignItems: 'center'},
  successGradient: {width: 92, height: 92, borderRadius: 46, alignItems: 'center', justifyContent: 'center'},
  successTitle: {marginTop: 18, color: '#17355E', fontSize: 20, fontWeight: '900', textAlign: 'center'},
  successText: {marginTop: 10, color: '#6E7E95', fontSize: 13, lineHeight: 20, textAlign: 'center'},
  deviceIdCard: {marginTop: 20, padding: 17, borderRadius: 18, alignItems: 'center', backgroundColor: '#F0F6FF', borderWidth: 1, borderColor: '#D6E4F8'},
  deviceIdLabel: {color: '#6E7E95', fontSize: 10, letterSpacing: 1.1, fontWeight: '900'},
  deviceId: {marginTop: 8, color: '#17355E', fontSize: 17, fontWeight: '900', letterSpacing: 0.7},
  dashboardButton: {marginTop: 22, borderRadius: 17, overflow: 'hidden'},
  dashboardGradient: {minHeight: 58, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, borderRadius: 17},
  dashboardText: {color: '#FFFFFF', fontSize: 15, fontWeight: '900'},
});
