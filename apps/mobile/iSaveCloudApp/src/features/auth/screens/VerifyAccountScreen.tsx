import React, {useCallback, useEffect, useState} from 'react';
import {ActivityIndicator, Alert, Pressable, StyleSheet, Text, View} from 'react-native';
import {Ionicons} from '@expo/vector-icons';

import {AuthScreenShell} from '../components/AuthScreenShell';
import {PrimaryAuthButton} from '../components/PrimaryAuthButton';
import {resendVerification, verifyEmailToken} from '../auth.service';
import {useI18n} from '../../../i18n/I18nProvider';

type Props = {
  email: string;
  verificationToken?: string;
  onVerified: () => void;
  onBack: () => void;
};

export default function VerifyAccountScreen({email, verificationToken, onVerified, onBack}: Props): React.JSX.Element {
  const {t} = useI18n();
  const [status, setStatus] = useState<'idle' | 'verifying' | 'verified' | 'failed'>('idle');
  const [seconds, setSeconds] = useState(60);
  const [token, setToken] = useState(verificationToken);

  const verify = useCallback(
    async (candidate?: string) => {
      const useToken = candidate ?? token;
      if (!useToken) {
        setStatus('failed');
        return;
      }

      setStatus('verifying');
      try {
        await verifyEmailToken(useToken);
        setStatus('verified');
      } catch (error) {
        setStatus('failed');
        Alert.alert(t('m.verifyAccountScreen.verificationFailed'), error instanceof Error ? error.message : t('m.createAccountScreen.pleaseTryAgain'));
      }
    },
    [token],
  );

  useEffect(() => {
    if (verificationToken) void verify(verificationToken);
  }, [verificationToken, verify]);

  useEffect(() => {
    const interval = setInterval(() => setSeconds(current => Math.max(0, current - 1)), 1000);
    return () => clearInterval(interval);
  }, []);

  async function resend() {
    if (seconds > 0) return;

    try {
      const result = await resendVerification(email);
      setToken(result.verificationToken);
      setSeconds(60);
      setStatus('idle');
      Alert.alert(t('m.verifyAccountScreen.linkSent'), t('m.verifyAccountScreen.aNewVerificationLinkWas'));
    } catch (error) {
      Alert.alert(t('m.verifyAccountScreen.unableToResend'), error instanceof Error ? error.message : t('m.createAccountScreen.pleaseTryAgain'));
    }
  }

  return (
    <AuthScreenShell
      title={t('m.verifyAccountScreen.verifyYourAccount')}
      subtitle={`We sent a secure verification link to ${email}.`}
      icon="mail-open-outline"
      onBack={onBack}>
      <View style={styles.statusBox}>
        {status === 'verifying' ? (
          <ActivityIndicator size="large" color="#2878FF" />
        ) : (
          <View style={[styles.statusIcon, status === 'verified' && styles.statusIconSuccess]}>
            <Ionicons
              name={status === 'verified' ? 'checkmark-circle' : 'mail-unread-outline'}
              size={40}
              color={status === 'verified' ? '#0CA75B' : '#2878FF'}
            />
          </View>
        )}

        <Text style={styles.statusTitle}>
          {status === 'verified'
            ? t('m.verifyAccountScreen.yourEmailIsVerified')
            : status === 'verifying'
              ? t('m.verifyAccountScreen.verifyingYourEmail')
              : t('m.verifyAccountScreen.tapVerifyToConfirmYour')}
        </Text>

        <Text style={styles.statusText}>
          {t('m.verifyAccountScreen.isavecloudNeverStoresThisLink')}
        </Text>
      </View>

      {status === 'verified' ? (
        <PrimaryAuthButton title={t('web.advanced.continue')} icon="arrow-forward" onPress={onVerified} />
      ) : (
        <PrimaryAuthButton
          title={t('m.verifyAccountScreen.verifyAccount')}
          icon="shield-checkmark-outline"
          loading={status === 'verifying'}
          disabled={!token}
          onPress={() => void verify()}
        />
      )}

      <Pressable onPress={resend} disabled={seconds > 0} style={styles.resend}>
        <Text style={[styles.resendText, seconds > 0 && styles.resendDisabled]}>
          {seconds > 0 ? `Resend link in ${seconds}s` : t('m.verifyAccountScreen.resendVerificationLink')}
        </Text>
      </Pressable>
    </AuthScreenShell>
  );
}

const styles = StyleSheet.create({
  statusBox: {alignItems: 'center', paddingVertical: 6, marginBottom: 8},
  statusIcon: {
    width: 84,
    height: 84,
    borderRadius: 42,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EAF2FF',
  },
  statusIconSuccess: {backgroundColor: '#E7F8EF'},
  statusTitle: {marginTop: 16, color: '#17355E', fontSize: 18, fontWeight: '900', textAlign: 'center'},
  statusText: {marginTop: 8, marginBottom: 6, color: '#6F7F96', fontSize: 12.5, lineHeight: 19, textAlign: 'center'},
  resend: {marginTop: 20, alignItems: 'center'},
  resendText: {color: '#1760E8', fontSize: 14, fontWeight: '800'},
  resendDisabled: {color: '#8D99AA'},
});
