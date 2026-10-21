import React, {useEffect, useState} from 'react';
import {ActivityIndicator, Alert, StyleSheet, Text, View} from 'react-native';

import {OnboardingShell} from '../components/OnboardingShell';
import {DeviceSummaryCard} from '../components/DeviceSummaryCard';
import {PrimaryAuthButton} from '../../auth/components/PrimaryAuthButton';
import {detectCurrentDevice} from '../onboarding.service';
import type {DetectedDevice} from '../onboarding.types';
import {useI18n} from '../../../i18n/I18nProvider';

type Props = {onDone: (device: DetectedDevice) => void};

export default function DetectDeviceScreen({onDone}: Props): React.JSX.Element {
  const {t} = useI18n();
  const [device, setDevice] = useState<DetectedDevice | null>(null);
  const [loading, setLoading] = useState(true);

  async function detect() {
    setLoading(true);
    try {
      const detected = await detectCurrentDevice();
      setDevice(detected);
    } catch (error) {
      Alert.alert(t('m.registerDeviceScreen.deviceDetectionFailed'), error instanceof Error ? error.message : t('m.createAccountScreen.pleaseTryAgain'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void detect();
  }, []);

  return (
    <OnboardingShell
      step={4}
      title={t('m.detectDeviceScreen.detectThisDevice')}
      subtitle={t('m.detectDeviceScreen.isavecloudReadsSafeDeviceDetails')}
      icon="scan-circle-outline">
      {loading ? (
        <View style={styles.loading}>
          <ActivityIndicator size="large" color="#2878FF" />
          <Text style={styles.loadingText}>{t('m.detectDeviceScreen.detectingDeviceSecurely')}</Text>
        </View>
      ) : device ? (
        <DeviceSummaryCard device={device} />
      ) : (
        <Text style={styles.errorText}>{t('m.detectDeviceScreen.noDeviceInformationWasDetected')}</Text>
      )}

      <View style={styles.spacer} />

      <PrimaryAuthButton
        title={device ? t('m.detectDeviceScreen.confirmThisDevice') : t('m.detectDeviceScreen.retryDetection')}
        icon={device ? 'arrow-forward' : 'refresh-outline'}
        loading={loading}
        onPress={() => (device ? onDone(device) : void detect())}
      />
    </OnboardingShell>
  );
}

const styles = StyleSheet.create({
  loading: {paddingVertical: 30, alignItems: 'center'},
  loadingText: {marginTop: 14, color: '#6F7F96', fontSize: 13, fontWeight: '600'},
  errorText: {color: '#DF4B4B', textAlign: 'center', fontWeight: '700'},
  spacer: {height: 22},
});
