import React, {useCallback, useEffect, useState} from 'react';
import {Alert, Pressable, StyleSheet, Text, View} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import {Ionicons} from '@expo/vector-icons';

import {OnboardingShell} from '../components/OnboardingShell';
import {PrimaryAuthButton} from '../../auth/components/PrimaryAuthButton';
import {markRecoverySecretViewed, requestRecoverySecret} from '../onboarding.service';
import {useI18n} from '../../../i18n/I18nProvider';

type Props = {token: string; onDone: () => void};

export default function RecoverySecretScreen({token, onDone}: Props): React.JSX.Element {
  const {t} = useI18n();
  const [recoverySecret, setRecoverySecret] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadRecoverySecret = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setRecoverySecret(null);
    setAcknowledged(false);
    try {
      const result = await requestRecoverySecret(token);
      if (!result.recoverySecret) throw new Error(t('m.recoverySecretScreen.theServerReturnedAnEmpty'));
      setRecoverySecret(result.recoverySecret);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : t('m.recoverySecretScreen.pleaseCheckYourConnectionAnd'));
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadRecoverySecret();
  }, [loadRecoverySecret]);

  async function copySecret() {
    if (!recoverySecret) return;
    await Clipboard.setStringAsync(recoverySecret);
    // Do not leave the secret on the clipboard: clear it after a minute if it is still there.
    setTimeout(() => { void Clipboard.getStringAsync().then(current => (current === recoverySecret ? Clipboard.setStringAsync('') : undefined)).catch(() => undefined); }, 60000);
    Alert.alert(t('m.recoverySecretScreen.copied'), t('m.recoverySecretScreen.storeItInASecure'));
  }

  async function continueSetup() {
    if (!acknowledged || !recoverySecret || submitting) return;
    setSubmitting(true);
    try {
      await markRecoverySecretViewed(token);
      onDone();
    } catch (error) {
      Alert.alert(t('m.forgotPasswordScreen.unableToContinue'), error instanceof Error ? error.message : t('m.recoverySecretScreen.pleaseCheckYourConnectionAnd'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <OnboardingShell
      step={3}
      title={t('m.recoverySecretScreen.saveYourRecoverySecret')}
      subtitle={t('m.recoverySecretScreen.thisOneTimeSecretCan')}
      icon="key-outline">
      <View style={styles.warning}>
        <Ionicons name="alert-circle-outline" size={21} color="#B26A00" />
        <Text style={styles.warningText}>{t('m.recoverySecretScreen.thisSecretIsDisplayedOnly')}</Text>
      </View>

      <View style={styles.secretBox}>
        <Text style={styles.secretLabel}>{t('m.recoverySecretScreen.oneTimeRecoverySecret')}</Text>

        <Text selectable style={styles.secret}>
          {loading ? t('m.recoverySecretScreen.generating') : recoverySecret ?? 'Unavailable'}
        </Text>

        {recoverySecret ? (
          <Pressable onPress={copySecret} style={styles.copyButton}>
            <Ionicons name="copy-outline" size={17} color="#1760E8" />
            <Text style={styles.copyText}>{t('m.recoverySecretScreen.copySecurely')}</Text>
          </Pressable>
        ) : loading ? null : (
          <Pressable accessibilityRole="button" onPress={() => void loadRecoverySecret()} style={styles.retryButton}>
            <Ionicons name="refresh" size={17} color="#FFFFFF" />
            <Text style={styles.retryText}>{t('m.recoverySecretScreen.tryAgain')}</Text>
          </Pressable>
        )}
      </View>

      {loadError ? <Text style={styles.errorText}>{loadError}</Text> : null}

      <Pressable onPress={() => setAcknowledged(current => !current)} style={styles.ackRow}>
        <View style={[styles.checkbox, acknowledged && styles.checkboxActive]}>
          {acknowledged ? <Ionicons name="checkmark" size={16} color="#FFFFFF" /> : null}
        </View>

        <Text style={styles.ackText}>{t('m.recoverySecretScreen.iSavedThisRecoverySecret')}</Text>
      </Pressable>

      <PrimaryAuthButton
        title={t('web.advanced.continue')}
        icon="arrow-forward"
        loading={loading || submitting}
        disabled={loading || submitting || !acknowledged || !recoverySecret}
        onPress={continueSetup}
      />
    </OnboardingShell>
  );
}

const styles = StyleSheet.create({
  warning: {padding: 13, flexDirection: 'row', alignItems: 'flex-start', borderRadius: 16, backgroundColor: '#FFF5E6', borderWidth: 1, borderColor: '#F3D5A5'},
  warningText: {flex: 1, marginLeft: 10, color: '#8A5A13', fontSize: 12, lineHeight: 18, fontWeight: '600'},
  secretBox: {marginTop: 18, padding: 18, borderRadius: 20, backgroundColor: '#F0F6FF', borderWidth: 1, borderColor: '#D6E4F8', alignItems: 'center'},
  secretLabel: {color: '#6C7C93', fontSize: 11, letterSpacing: 1.1, fontWeight: '900'},
  secret: {marginTop: 13, color: '#17355E', fontSize: 18, lineHeight: 26, letterSpacing: 1.3, fontWeight: '900', textAlign: 'center'},
  copyButton: {marginTop: 15, flexDirection: 'row', alignItems: 'center', gap: 6},
  copyText: {color: '#1760E8', fontSize: 13, fontWeight: '800'},
  retryButton: {marginTop: 15, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: '#1760E8'},
  retryText: {color: '#FFFFFF', fontSize: 13, fontWeight: '900'},
  errorText: {marginTop: 10, color: '#B42318', fontSize: 12, lineHeight: 17, textAlign: 'center'},
  ackRow: {marginVertical: 20, flexDirection: 'row', alignItems: 'flex-start'},
  checkbox: {width: 22, height: 22, marginRight: 11, borderRadius: 7, borderWidth: 1.5, borderColor: '#BCC8D8', alignItems: 'center', justifyContent: 'center'},
  checkboxActive: {borderColor: '#2878FF', backgroundColor: '#2878FF'},
  ackText: {flex: 1, color: '#64748B', fontSize: 12.5, lineHeight: 18},
});
