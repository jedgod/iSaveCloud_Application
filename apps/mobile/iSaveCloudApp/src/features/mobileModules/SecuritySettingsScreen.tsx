import React, {useEffect, useState} from 'react';
import * as Device from 'expo-device';
import {Platform} from 'react-native';
import {ActivityIndicator, Alert, Pressable, StyleSheet, Switch, Text, View} from 'react-native';
import {privacyAccountService} from '../../services/privacyAccount.service';
import {getMfaStatus} from '../auth/mfa.service';
import {StepUpPasswordModal} from '../auth/components/StepUpPasswordModal';
import {useStepUp} from '../auth/useStepUp';
import {listTrustedDevices, registerThisDeviceAsTrusted, type TrustedDevice} from '../auth/trustedDevice.service';
import {registerPushMfaDevice} from '../auth/pushMfa.service';
import {
  getSettings,
  updateSettings,
  type MobileSettings,
} from './mobileModules.service';
import {useI18n} from '../../i18n/I18nProvider';

type Props = {
  email: string;
  name: string;
  planName: string;
  token: string;
  onActivity?: (message: string) => void;
  onManageMfa?: () => void;
};

const DEFAULT_SETTINGS: MobileSettings = {
  biometric: true,
  evidenceAutoBackup: false,
  locationHeartbeat: true,
  lostModeAlerts: true,
  trustedContactAlerts: true,
  twoFactor: true,
};

export default function SecuritySettingsScreen({
  email,
  name,
  onActivity,
  onManageMfa,
  planName,
  token,
}: Props): React.JSX.Element {
  const {t} = useI18n();
  const [settings, setSettings] = useState<MobileSettings>(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [mfaEnabled, setMfaEnabled] = useState<boolean | null>(null);
  const [trustedDevices, setTrustedDevices] = useState<TrustedDevice[]>([]);
  const [registeringTrust, setRegisteringTrust] = useState(false);
  const {runWithStepUp, stepUpModalProps} = useStepUp(token);

  useEffect(() => {
    setLoading(true);
    getSettings(token)
      .then(setSettings)
      .catch(error => {
        setMessage(error instanceof Error ? error.message : t('m.securitySettingsScreen.unableToLoadSettings'));
      })
      .finally(() => setLoading(false));
  }, [token]);

  useEffect(() => {
    getMfaStatus(token)
      .then(status => setMfaEnabled(status.enabled))
      .catch(() => setMfaEnabled(null));
  }, [token]);

  useEffect(() => {
    listTrustedDevices(token)
      .then(setTrustedDevices)
      .catch(() => setTrustedDevices([]));
  }, [token]);

  async function enablePushApproval() {
    setRegisteringTrust(true);
    try {
      const publicName = `${Device.deviceName || (Platform.OS === 'ios' ? 'iPhone' : 'Android device')}`;
      const trusted = await runWithStepUp(() => registerThisDeviceAsTrusted(token, publicName));
      await registerPushMfaDevice(token, trusted.id);
      setTrustedDevices(current => [trusted, ...current.filter(item => item.id !== trusted.id)]);
      onActivity?.('This device was registered for push sign-in approval');
      Alert.alert(t('m.securitySettingsScreen.pushApprovalEnabled'), t('m.securitySettingsScreen.thisDeviceCanNowApprove'));
    } catch (error) {
      Alert.alert(t('m.securitySettingsScreen.unableToEnablePushApproval'), error instanceof Error ? error.message : t('m.createAccountScreen.pleaseTryAgain'));
    } finally {
      setRegisteringTrust(false);
    }
  }

  async function toggle(key: keyof MobileSettings) {
    const next = {...settings, [key]: !settings[key]};
    setSettings(next);
    setMessage('Saving settings...');
    try {
      const saved = await updateSettings(token, next);
      setSettings(saved);
      setMessage('Settings saved.');
      onActivity?.('Mobile security settings updated');
    } catch (error) {
      setSettings(settings);
      setMessage(error instanceof Error ? error.message : t('m.securitySettingsScreen.unableToSaveSettings'));
    }
  }

  function confirmLocationDeletion() {
    Alert.alert(t('m.securitySettingsScreen.deleteLocationHistory'),t('m.securitySettingsScreen.thisPermanentlyDeletesRetainedLocation'),[{text:t('web.advanced.cancel'),style:'cancel'},{text:t('m.securitySettingsScreen.delete'),style:'destructive',onPress:()=>void privacyAccountService.deleteLocationHistory(token).then(()=>setMessage(t('m.securitySettingsScreen.locationHistoryDeleted'))).catch(error=>setMessage(error instanceof Error?error.message:t('m.securitySettingsScreen.unableToDeleteLocationHistory')))}]);
  }

  function confirmAccountDeletion() {
    Alert.alert(t('m.securitySettingsScreen.scheduleAccountDeletion'),t('m.securitySettingsScreen.yourSessionsWillBeRevoked'),[{text:t('web.advanced.cancel'),style:'cancel'},{text:t('m.securitySettingsScreen.scheduleDeletion'),style:'destructive',onPress:()=>void runWithStepUp(()=>privacyAccountService.requestDeletion(token,'Requested from mobile privacy settings')).then(result=>setMessage(`Account deletion scheduled for ${new Date(result.scheduledDeletionAt).toLocaleDateString()}.`)).catch(error=>setMessage(error instanceof Error?error.message:t('m.securitySettingsScreen.unableToScheduleAccountDeletion')))}]);
  }

  return (
    <View style={styles.stack}>
      <Text style={styles.eyebrow}>{t('web.dashboard.accountSecurity')}</Text>
      <Text style={styles.heading}>{t('m.securitySettingsScreen.settingsLog')}</Text>
      <Text style={styles.body}>
        {t('m.securitySettingsScreen.controlRecoveryNotificationsPrivacyDefaults')}
      </Text>

      <View style={styles.profileCard}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{name.slice(0, 1).toUpperCase()}</Text>
        </View>
        <View style={styles.profileBody}>
          <Text style={styles.profileName}>{name}</Text>
          <Text style={styles.muted}>{email}</Text>
        </View>
        <Text style={styles.plan}>{planName.toUpperCase()}</Text>
      </View>

      {loading ? <ActivityIndicator color="#2563ff" /> : null}
      {message ? <Text style={styles.message}>{message}</Text> : null}

      <Section title={t('web.vault.securityControls')} />
      <SettingRow
        label={t('m.securitySettingsScreen.biometricUnlock')}
        description={t('m.securitySettingsScreen.requireDeviceBiometricVerificationBefore')}
        value={settings.biometric}
        onChange={() => toggle('biometric')}
      />
      <Pressable accessibilityRole="button" onPress={onManageMfa} style={({pressed}) => [styles.settingCard, pressed && styles.pressed]}>
        <View style={styles.settingText}>
          <Text style={styles.settingTitle}>{t('m.securitySettingsScreen.twoStepVerificationAuthenticatorApp')}</Text>
          <Text style={styles.muted}>
            {mfaEnabled === null
              ? t('m.securitySettingsScreen.checkingStatus')
              : mfaEnabled
                ? t('m.securitySettingsScreen.enabledATotpCodeIs')
                : t('m.securitySettingsScreen.notEnabledAddAnAuthenticator')}
          </Text>
        </View>
        <Text style={styles.mfaStatusPill}>{mfaEnabled ? t('m.securitySettingsScreen.on') : t('m.securitySettingsScreen.setUp')}</Text>
      </Pressable>
      <SettingRow
        label={t('m.securitySettingsScreen.evidenceAutoBackup')}
        description={t('m.securitySettingsScreen.automaticallyProtectEvidenceSnapshotsIn')}
        value={settings.evidenceAutoBackup}
        onChange={() => toggle('evidenceAutoBackup')}
      />

      <Section title={t('m.securitySettingsScreen.recoveryNotifications')} />
      <SettingRow
        label={t('m.securitySettingsScreen.lostModeAlerts')}
        description={t('m.securitySettingsScreen.notifyWhenLostModeSim')}
        value={settings.lostModeAlerts}
        onChange={() => toggle('lostModeAlerts')}
      />
      <SettingRow
        label={t('m.securitySettingsScreen.locationHeartbeat')}
        description={t('m.securitySettingsScreen.recordConsentBasedLocationSignal')}
        value={settings.locationHeartbeat}
        onChange={() => toggle('locationHeartbeat')}
      />
      <SettingRow
        label={t('m.securitySettingsScreen.trustedContactAlerts')}
        description={t('m.securitySettingsScreen.notifyFamilyContactsDuringRecovery')}
        value={settings.trustedContactAlerts}
        onChange={() => toggle('trustedContactAlerts')}
      />

      <Pressable
        accessibilityRole="button"
        onPress={() => onActivity?.('Settings change log viewed')}
        style={({pressed}) => [styles.outlineButton, pressed && styles.pressed]}>
        <Text style={styles.outlineButtonText}>{t('m.securitySettingsScreen.viewSettingsChangeLog')}</Text>
      </Pressable>

      <Section title={t('m.securitySettingsScreen.trustedDevicesPushApproval')} />
      <View style={styles.settingCard}>
        <View style={styles.settingText}>
          <Text style={styles.settingTitle}>{t('m.securitySettingsScreen.approveSignInsFromThis')}</Text>
          <Text style={styles.muted}>
            {trustedDevices.length > 0
              ? `${trustedDevices.length} trusted device${trustedDevices.length === 1 ? '' : 's'} can approve risky sign-ins.`
              : t('m.securitySettingsScreen.turnThisPhoneIntoAn')}
          </Text>
        </View>
        <Pressable
          onPress={enablePushApproval}
          disabled={registeringTrust}
          style={[styles.action, registeringTrust && styles.actionDisabled]}>
          {registeringTrust ? <ActivityIndicator color="#FFFFFF" size="small" /> : <Text style={styles.actionText}>{t('m.securitySettingsScreen.enable')}</Text>}
        </Pressable>
      </View>

      <Section title={t('m.securitySettingsScreen.privacyControls')} />
      <Pressable accessibilityRole="button" onPress={confirmLocationDeletion} style={({pressed}) => [styles.outlineButton, pressed && styles.pressed]}>
        <Text style={styles.outlineButtonText}>{t('m.securitySettingsScreen.deleteLocationHistory2')}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={confirmAccountDeletion} style={({pressed}) => [styles.outlineButton, styles.dangerButton, pressed && styles.pressed]}>
        <Text style={[styles.outlineButtonText, styles.dangerText]}>{t('m.securitySettingsScreen.scheduleAccountDeletion2')}</Text>
      </Pressable>

      <StepUpPasswordModal {...stepUpModalProps} />
    </View>
  );
}

function Section({title}: {title: string}) {
  return <Text style={styles.section}>{title}</Text>;
}

function SettingRow({
  description,
  label,
  onChange,
  value,
}: {
  description: string;
  label: string;
  onChange: () => void;
  value: boolean;
}) {
  return (
    <View style={styles.settingCard}>
      <View style={styles.settingText}>
        <Text style={styles.settingTitle}>{label}</Text>
        <Text style={styles.muted}>{description}</Text>
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{false: '#cbd5e1', true: '#bfdbfe'}}
        thumbColor={value ? '#2563ff' : '#f8fafc'}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  stack: {
    gap: 12,
  },
  eyebrow: {
    color: '#0f56ff',
    fontSize: 12,
    fontWeight: '900',
    textTransform: 'uppercase',
  },
  heading: {
    color: '#061b46',
    fontSize: 24,
    fontWeight: '900',
  },
  body: {
    color: '#42577a',
    fontSize: 15,
    lineHeight: 22,
  },
  profileCard: {
    alignItems: 'center',
    borderColor: '#d2def1',
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 12,
    padding: 14,
  },
  avatar: {
    alignItems: 'center',
    backgroundColor: '#2563ff',
    borderRadius: 22,
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  avatarText: {
    color: '#ffffff',
    fontWeight: '900',
  },
  profileBody: {
    flex: 1,
  },
  profileName: {
    color: '#061b46',
    fontSize: 16,
    fontWeight: '900',
  },
  muted: {
    color: '#64748b',
    lineHeight: 19,
    marginTop: 3,
  },
  plan: {
    backgroundColor: '#dbeafe',
    borderRadius: 999,
    color: '#0f56ff',
    fontSize: 11,
    fontWeight: '900',
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  message: {
    backgroundColor: '#eff6ff',
    borderRadius: 12,
    color: '#0f3fb6',
    fontWeight: '800',
    padding: 12,
  },
  section: {
    color: '#061b46',
    fontSize: 18,
    fontWeight: '900',
    marginTop: 4,
  },
  settingCard: {
    alignItems: 'center',
    borderColor: '#d2def1',
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 12,
    padding: 14,
  },
  settingText: {
    flex: 1,
  },
  settingTitle: {
    color: '#061b46',
    fontSize: 16,
    fontWeight: '900',
  },
  outlineButton: {
    alignItems: 'center',
    backgroundColor: '#ffffff',
    borderColor: '#c9d8f0',
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 48,
    paddingHorizontal: 12,
  },
  outlineButtonText: {
    color: '#0f56ff',
    fontSize: 15,
    fontWeight: '900',
  },
  pressed: {
    opacity: 0.75,
  },
  dangerButton: {borderColor: '#b42318'},
  dangerText: {color: '#b42318'},
  action: {
    minWidth: 80,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    paddingHorizontal: 14,
    backgroundColor: '#2563ff',
  },
  actionDisabled: {opacity: 0.7},
  actionText: {color: '#ffffff', fontSize: 13, fontWeight: '900'},
  mfaStatusPill: {
    backgroundColor: '#dbeafe',
    borderRadius: 999,
    color: '#0f56ff',
    fontSize: 11,
    fontWeight: '900',
    overflow: 'hidden',
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
});
