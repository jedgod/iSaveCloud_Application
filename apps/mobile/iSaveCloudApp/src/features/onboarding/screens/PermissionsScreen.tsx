import React, {useState} from 'react';
import {Alert, StyleSheet, Text} from 'react-native';

import {OnboardingShell} from '../components/OnboardingShell';
import {PermissionCard} from '../components/PermissionCard';
import {PrimaryAuthButton} from '../../auth/components/PrimaryAuthButton';
import {requestLocationPermission, requestNotificationPermission} from '../permissions.service';
import {completeOnboarding} from '../onboarding.service';
import {useI18n} from '../../../i18n/I18nProvider';

type Props = {token: string; onDone: () => void};

export default function PermissionsScreen({token, onDone}: Props): React.JSX.Element {
  const {t, tx} = useI18n();
  const [locationGranted, setLocationGranted] = useState(false);
  const [notificationGranted, setNotificationGranted] = useState(false);
  const [locationLoading, setLocationLoading] = useState(false);
  const [notificationLoading, setNotificationLoading] = useState(false);
  const [completing, setCompleting] = useState(false);

  async function allowLocation() {
    setLocationLoading(true);
    try {
      const result = await requestLocationPermission();
      setLocationGranted(result.granted);
      if (!result.granted) {
        Alert.alert(t('m.permissionsScreen.locationNotGranted'), t('m.permissionsScreen.youCanEnableLocationLater'));
      }
    } finally {
      setLocationLoading(false);
    }
  }

  async function allowNotifications() {
    setNotificationLoading(true);
    try {
      const result = await requestNotificationPermission();
      setNotificationGranted(result.granted);
      if (result.unavailable) {
        Alert.alert(
          tx('Notifications unavailable'),
          tx('This build cannot show notifications (for example, Expo Go). Install the iSaveCloud app build to receive security and recovery alerts.'),
        );
      } else if (!result.granted) {
        Alert.alert(t('m.permissionsScreen.notificationsNotGranted'), t('m.permissionsScreen.securityAndRecoveryAlertsMay'));
      }
    } finally {
      setNotificationLoading(false);
    }
  }

  async function finish() {
    setCompleting(true);
    try {
      await completeOnboarding(token, {
        locationPermissionGranted: locationGranted,
        notificationPermissionGranted: notificationGranted,
      });
      onDone();
    } catch (error) {
      Alert.alert(t('m.permissionsScreen.unableToCompleteSetup'), error instanceof Error ? error.message : t('m.createAccountScreen.pleaseTryAgain'));
    } finally {
      setCompleting(false);
    }
  }

  return (
    <OnboardingShell
      step={6}
      title={t('m.permissionsScreen.enableProtectionPermissions')}
      subtitle={t('m.permissionsScreen.thesePermissionsSupportDeviceRecovery')}
      icon="options-outline">
      <PermissionCard
        icon="location-outline"
        title={t('m.permissionsScreen.locationAccess')}
        description={t('m.permissionsScreen.supportsDeviceLocationUpdatesWhen')}
        granted={locationGranted}
        loading={locationLoading}
        onPress={allowLocation}
      />

      <PermissionCard
        icon="notifications-outline"
        title={t('m.permissionsScreen.securityNotifications')}
        description={t('m.permissionsScreen.receiveSignInSimChange')}
        granted={notificationGranted}
        loading={notificationLoading}
        onPress={allowNotifications}
      />

      <Text style={styles.note}>{t('m.permissionsScreen.youMayContinueWithoutGranting')}</Text>

      <PrimaryAuthButton title={t('m.permissionsScreen.completeSecureSetup')} icon="shield-checkmark-outline" loading={completing} onPress={finish} />
    </OnboardingShell>
  );
}

const styles = StyleSheet.create({
  note: {marginTop: 3, marginBottom: 18, color: '#738198', fontSize: 12, lineHeight: 18, textAlign: 'center'},
});
