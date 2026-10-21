import React, {useEffect, useState} from 'react';
import {Alert, Pressable, StyleSheet, Text, View} from 'react-native';
import {Ionicons} from '@expo/vector-icons';
import * as LocalAuthentication from 'expo-local-authentication';

import {OnboardingShell} from '../components/OnboardingShell';
import {PrimaryAuthButton} from '../../auth/components/PrimaryAuthButton';
import {requireBiometric} from '../../../security/biometric';
import {updateBiometricPreference} from '../onboarding.service';
import {useI18n} from '../../../i18n/I18nProvider';

type Props = {token: string; onDone: (enabled: boolean) => void};

export default function BiometricsScreen({token, onDone}: Props): React.JSX.Element {
  const {t} = useI18n();
  const [available, setAvailable] = useState(false);
  const [enrolled, setEnrolled] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void (async () => {
      const [hardware, isEnrolled] = await Promise.all([
        LocalAuthentication.hasHardwareAsync(),
        LocalAuthentication.isEnrolledAsync(),
      ]);
      setAvailable(hardware);
      setEnrolled(isEnrolled);
      setLoading(false);
    })();
  }, []);

  async function enableBiometrics() {
    if (!available || !enrolled) {
      Alert.alert(
        t('m.biometricsScreen.biometricsUnavailable'),
        t('m.biometricsScreen.setUpFaceIdTouch'),
      );
      return;
    }

    try {
      await requireBiometric(t('m.biometricsScreen.confirmYourIdentity'));
    } catch {
      return;
    }

    await updateBiometricPreference(token, true);
    setEnabled(true);
  }

  async function continueSetup() {
    if (!enabled) {
      await updateBiometricPreference(token, false);
    }
    onDone(enabled);
  }

  return (
    <OnboardingShell
      step={2}
      title={t('m.biometricsScreen.enableBiometricProtection')}
      subtitle={t('m.biometricsScreen.useYourDeviceBiometricsBefore')}
      icon="finger-print-outline">
      <View style={styles.hero}>
        <View style={styles.biometricIcon}>
          <Ionicons name="finger-print-outline" size={60} color="#2878FF" />
        </View>

        <Text style={styles.statusTitle}>
          {enabled
            ? t('m.biometricsScreen.biometricProtectionEnabled')
            : loading
              ? t('m.biometricsScreen.checkingYourDevice')
              : available && enrolled
                ? t('m.biometricsScreen.biometricsAreReady')
                : t('m.biometricsScreen.biometricsAreNotConfigured')}
        </Text>

        <Text style={styles.statusText}>{t('m.biometricsScreen.biometricAuthenticationStaysOnYour')}</Text>
      </View>

      {!enabled ? (
        <PrimaryAuthButton title={t('m.biometricsScreen.enableBiometrics')} icon="finger-print-outline" loading={loading} onPress={enableBiometrics} />
      ) : null}

      <Pressable onPress={continueSetup} style={styles.continueLink}>
        <Text style={styles.continueText}>{enabled ? t('web.advanced.continue') : t('m.biometricsScreen.skipForNow')}</Text>
      </Pressable>
    </OnboardingShell>
  );
}

const styles = StyleSheet.create({
  hero: {alignItems: 'center', paddingVertical: 6},
  biometricIcon: {width: 108, height: 108, borderRadius: 54, alignItems: 'center', justifyContent: 'center', backgroundColor: '#EAF2FF'},
  statusTitle: {marginTop: 18, color: '#17355E', fontSize: 18, fontWeight: '900', textAlign: 'center'},
  statusText: {marginTop: 8, marginBottom: 22, color: '#6F7F96', fontSize: 12.5, lineHeight: 19, textAlign: 'center'},
  continueLink: {marginTop: 18, alignItems: 'center'},
  continueText: {color: '#1760E8', fontSize: 14, fontWeight: '800'},
});
