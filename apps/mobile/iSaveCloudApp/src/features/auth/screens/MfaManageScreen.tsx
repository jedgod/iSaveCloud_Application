import React, {useEffect, useState} from 'react';
import {ActivityIndicator, Alert, Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {Ionicons} from '@expo/vector-icons';

import {AuthScreenShell} from '../components/AuthScreenShell';
import {PrimaryAuthButton} from '../components/PrimaryAuthButton';
import {StepUpPasswordModal} from '../components/StepUpPasswordModal';
import {disableMfa, getMfaStatus, regenerateRecoveryCodes, type MfaStatus} from '../mfa.service';
import {useStepUp} from '../useStepUp';
import {useI18n} from '../../../i18n/I18nProvider';

type Props = {
  token: string;
  onBack: () => void;
  onDisabled: () => void;
};

export default function MfaManageScreen({token, onBack, onDisabled}: Props): React.JSX.Element {
  const {t} = useI18n();
  const {runWithStepUp, stepUpModalProps} = useStepUp(token);
  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [code, setCode] = useState('');
  const [regenerating, setRegenerating] = useState(false);
  const [disabling, setDisabling] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  useEffect(() => {
    loadStatus();
  }, []);

  function loadStatus() {
    setLoadingStatus(true);
    getMfaStatus(token)
      .then(setStatus)
      .catch(() => setStatus(null))
      .finally(() => setLoadingStatus(false));
  }

  async function handleRegenerate() {
    if (code.length !== 6) return;

    setRegenerating(true);
    try {
      const result = await runWithStepUp(() => regenerateRecoveryCodes(token, code));
      setRecoveryCodes(result.recoveryCodes);
      setCode('');
      loadStatus();
    } catch (error) {
      Alert.alert(t('m.mfaManageScreen.unableToRegenerateCodes'), error instanceof Error ? error.message : t('m.createAccountScreen.pleaseTryAgain'));
    } finally {
      setRegenerating(false);
    }
  }

  function confirmDisable() {
    Alert.alert(
      t('m.mfaManageScreen.disableTwoStepVerification'),
      t('m.mfaManageScreen.yourAccountWillOnlyRequire'),
      [
        {text: t('web.advanced.cancel'), style: 'cancel'},
        {text: t('m.mfaManageScreen.disable'), style: 'destructive', onPress: () => void handleDisable()},
      ],
    );
  }

  async function handleDisable() {
    // Disabling MFA needs the current authenticator code (server-enforced); reuse the code field above.
    if (code.length !== 6) {
      Alert.alert(t('m.mfaManageScreen.unableToDisable'), 'Enter the 6-digit code from your authenticator app first.');
      return;
    }
    setDisabling(true);
    try {
      await runWithStepUp(() => disableMfa(token, code));
      onDisabled();
    } catch (error) {
      Alert.alert(t('m.mfaManageScreen.unableToDisable'), error instanceof Error ? error.message : t('m.createAccountScreen.pleaseTryAgain'));
    } finally {
      setDisabling(false);
    }
  }

  if (loadingStatus) {
    return (
      <AuthScreenShell title={t('m.mfaManageScreen.twoStepVerification')} subtitle={t('m.mfaManageScreen.loadingYourCurrentSettings')} icon="shield-half-outline" onBack={onBack}>
        <ActivityIndicator color="#2878FF" style={styles.loading} />
      </AuthScreenShell>
    );
  }

  if (recoveryCodes) {
    return (
      <AuthScreenShell
        title={t('m.mfaManageScreen.newRecoveryCodes')}
        subtitle={t('m.mfaManageScreen.yourPreviousRecoveryCodesNo')}
        icon="key-outline">
        <View style={styles.codesBox}>
          {recoveryCodes.map(item => (
            <Text key={item} selectable style={styles.codeItem}>
              {item}
            </Text>
          ))}
        </View>

        <PrimaryAuthButton title={t('m.mfaEnrollmentScreen.done')} icon="checkmark" onPress={() => setRecoveryCodes(null)} />
      </AuthScreenShell>
    );
  }

  return (
    <AuthScreenShell
      title={t('m.mfaManageScreen.twoStepVerification')}
      subtitle={t('m.mfaManageScreen.yourAccountIsProtectedWith')}
      icon="shield-checkmark-outline"
      onBack={onBack}>
      <View style={styles.statusBox}>
        <View style={styles.statusRow}>
          <Text style={styles.statusLabel}>{t('web.advanced.status')}</Text>
          <Text style={styles.statusValueOn}>{t('web.backendControls.enabled')}</Text>
        </View>
        <View style={styles.statusRow}>
          <Text style={styles.statusLabel}>{t('m.mfaManageScreen.enrolled')}</Text>
          <Text style={styles.statusValue}>{formatDate(status?.enrolledAt)}</Text>
        </View>
        <View style={styles.statusRow}>
          <Text style={styles.statusLabel}>{t('m.mfaManageScreen.lastVerified')}</Text>
          <Text style={styles.statusValue}>{formatDate(status?.lastVerifiedAt)}</Text>
        </View>
        <View style={styles.statusRow}>
          <Text style={styles.statusLabel}>{t('m.mfaManageScreen.recoveryCodesLeft')}</Text>
          <Text style={styles.statusValue}>{status?.remainingRecoveryCodes ?? 0}</Text>
        </View>
      </View>

      <Text style={styles.sectionTitle}>{t('m.mfaManageScreen.regenerateRecoveryCodes')}</Text>
      <Text style={styles.sectionBody}>{t('m.mfaManageScreen.enterYourCurrent6Digit')}</Text>

      <TextInput
        value={code}
        onChangeText={value => setCode(value.replace(/\D/g, '').slice(0, 6))}
        placeholder="123456"
        placeholderTextColor="#8A97AA"
        keyboardType="number-pad"
        maxLength={6}
        style={styles.codeInput}
      />

      <PrimaryAuthButton
        title={t('m.mfaManageScreen.regenerateCodes')}
        icon="refresh-outline"
        loading={regenerating}
        disabled={code.length !== 6}
        onPress={handleRegenerate}
      />

      <Pressable onPress={confirmDisable} disabled={disabling} style={styles.disableRow}>
        <Ionicons name="close-circle-outline" size={18} color="#DF4B4B" />
        <Text style={styles.disableText}>{disabling ? t('m.mfaManageScreen.disabling') : t('m.mfaManageScreen.disableTwoStepVerification2')}</Text>
      </Pressable>

      <StepUpPasswordModal {...stepUpModalProps} />
    </AuthScreenShell>
  );
}

function formatDate(value?: string | null): string {
  if (!value) return 'Not yet';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Not yet' : date.toLocaleString();
}

const styles = StyleSheet.create({
  loading: {marginTop: 20},
  statusBox: {padding: 16, borderRadius: 18, backgroundColor: '#F0F6FF', borderWidth: 1, borderColor: '#D6E4F8', marginBottom: 20},
  statusRow: {flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6},
  statusLabel: {color: '#6C7C93', fontSize: 13, fontWeight: '700'},
  statusValue: {color: '#17355E', fontSize: 13, fontWeight: '800'},
  statusValueOn: {color: '#0CA75B', fontSize: 13, fontWeight: '900'},
  sectionTitle: {color: '#17355E', fontSize: 15, fontWeight: '900'},
  sectionBody: {marginTop: 4, marginBottom: 14, color: '#6F7F96', fontSize: 12.5, lineHeight: 18},
  codeInput: {
    minHeight: 56,
    marginBottom: 14,
    paddingHorizontal: 16,
    borderWidth: 1.2,
    borderColor: '#D4DDEB',
    borderRadius: 16,
    backgroundColor: '#FFFFFF',
    color: '#132B4D',
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: 4,
    textAlign: 'center',
  },
  disableRow: {marginTop: 22, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7},
  disableText: {color: '#DF4B4B', fontSize: 13.5, fontWeight: '800'},
  codesBox: {padding: 16, borderRadius: 18, backgroundColor: '#F0F6FF', borderWidth: 1, borderColor: '#D6E4F8', marginBottom: 16},
  codeItem: {color: '#17355E', fontSize: 16, fontWeight: '800', letterSpacing: 1, paddingVertical: 6, textAlign: 'center'},
});
