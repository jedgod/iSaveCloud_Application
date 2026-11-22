import React, {useEffect, useRef, useState} from 'react';
import {ActivityIndicator, Alert, Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {Ionicons} from '@expo/vector-icons';

import {AuthScreenShell} from '../components/AuthScreenShell';
import {PrimaryAuthButton} from '../components/PrimaryAuthButton';
import {checkPushMfaApproval, verifyMfa, type MfaMethod} from '../auth.service';
import type {AuthSession} from '../types';
import {useI18n} from '../../../i18n/I18nProvider';

const CODE_LENGTH = 6;
const PUSH_POLL_INTERVAL_MS = 3000;

type Mode = 'code' | 'push';

type Props = {
  challengeToken: string;
  expiresInSeconds: number;
  allowedMethods: MfaMethod[];
  pushChallengeId?: string;
  onVerified: (session: AuthSession) => void;
  onBack: () => void;
};

export default function MfaScreen({
  challengeToken,
  expiresInSeconds,
  allowedMethods,
  pushChallengeId,
  onVerified,
  onBack,
}: Props): React.JSX.Element {
  const {t} = useI18n();
  const inputRef = useRef<TextInput>(null);
  const [code, setCode] = useState('');
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(expiresInSeconds);
  const [pushStatus, setPushStatus] = useState<'PENDING' | 'DENIED' | 'EXPIRED' | null>(null);

  const canUseRecoveryCode = allowedMethods.includes('RECOVERY_CODE');
  const canUsePush = allowedMethods.includes('PUSH_APPROVAL') && Boolean(pushChallengeId);
  const hasCodeMethod = allowedMethods.includes('TOTP') || canUseRecoveryCode;
  const [mode, setMode] = useState<Mode>(canUsePush && !hasCodeMethod ? 'push' : 'code');
  const expired = secondsLeft <= 0;

  useEffect(() => {
    const interval = setInterval(() => setSecondsLeft(current => Math.max(0, current - 1)), 1000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (mode !== 'push' || !pushChallengeId || expired) return;

    let cancelled = false;

    async function poll() {
      try {
        const result = await checkPushMfaApproval(pushChallengeId!, challengeToken);

        if (cancelled) return;

        if (result.status === 'APPROVED') {
          if (result.session) {
            onVerified(result.session);
          }
          return;
        }

        if (result.status === 'DENIED' || result.status === 'EXPIRED') {
          setPushStatus(result.status);
          return;
        }

        setPushStatus('PENDING');
      } catch {
        // Transient network errors during polling are ignored; the next
        // tick will retry automatically.
      }
    }

    void poll();
    const interval = setInterval(poll, PUSH_POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [mode, pushChallengeId, expired, onVerified]);

  function toggleRecoveryMode() {
    setUseRecoveryCode(current => !current);
    setCode('');
    setError(null);
  }

  async function submitMfa() {
    setLoading(true);
    setError(null);

    try {
      const session = await verifyMfa({
        challengeToken,
        code: useRecoveryCode ? code.trim().toUpperCase() : code.replace(/\D/g, ''),
      });

      onVerified(session);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Verification failed.');
    } finally {
      setLoading(false);
    }
  }

  function cancel() {
    Alert.alert(t('m.mfaScreen.cancelSignIn'), t('m.mfaScreen.returnToTheLoginScreen'), [
      {text: t('m.mfaScreen.stay'), style: 'cancel'},
      {text: t('m.mfaScreen.cancelSignIn'), style: 'destructive', onPress: onBack},
    ]);
  }

  const isValid = useRecoveryCode ? code.trim().length >= 8 : code.length === CODE_LENGTH;

  if (mode === 'push') {
    return (
      <AuthScreenShell
        title={t('m.mfaScreen.approveOnAnotherDevice')}
        subtitle={t('m.mfaScreen.weSentASignIn')}
        icon="phone-portrait-outline"
        onBack={cancel}>
        <View style={styles.pushBox}>
          {pushStatus === 'DENIED' ? (
            <>
              <Ionicons name="close-circle-outline" size={44} color="#DF4B4B" />
              <Text style={styles.pushTitle}>{t('m.mfaScreen.signInDenied')}</Text>
              <Text style={styles.pushBody}>{t('m.mfaScreen.theRequestWasDeclinedFrom')}</Text>
            </>
          ) : pushStatus === 'EXPIRED' || expired ? (
            <>
              <Ionicons name="time-outline" size={44} color="#DF4B4B" />
              <Text style={styles.pushTitle}>{t('m.mfaScreen.requestExpired')}</Text>
              <Text style={styles.pushBody}>{t('m.mfaScreen.cancelAndSignInAgain')}</Text>
            </>
          ) : (
            <>
              <ActivityIndicator size="large" color="#2878FF" />
              <Text style={styles.pushTitle}>{t('m.mfaScreen.waitingForApproval')}</Text>
              <Text style={styles.pushBody}>{t('m.mfaScreen.expiresIn')} {formatSeconds(secondsLeft)}</Text>
            </>
          )}
        </View>

        {hasCodeMethod ? (
          <Pressable onPress={() => setMode('code')} style={styles.switchMode}>
            <Text style={styles.switchModeText}>{t('m.mfaScreen.useACodeInstead')}</Text>
          </Pressable>
        ) : null}

        <Pressable onPress={cancel} style={styles.cancel}>
          <Text style={styles.cancelText}>{t('m.mfaScreen.cancelAndReturnToLogin')}</Text>
        </Pressable>
      </AuthScreenShell>
    );
  }

  return (
    <AuthScreenShell
      title={t('m.mfaManageScreen.twoStepVerification')}
      subtitle={
        useRecoveryCode
          ? t('m.mfaScreen.enterOneOfYourOne')
          : t('m.mfaScreen.enterThe6DigitCode')
      }
      icon="shield-half-outline"
      onBack={cancel}>
      {!useRecoveryCode ? (
        <>
          <Pressable onPress={() => inputRef.current?.focus()} style={styles.codeRow}>
            {Array.from({length: CODE_LENGTH}).map((_, index) => (
              <View key={index} style={[styles.codeBox, code[index] && styles.codeBoxActive]}>
                <Text style={styles.codeDigit}>{code[index] ?? ''}</Text>
              </View>
            ))}
          </Pressable>

          <TextInput
            ref={inputRef}
            value={code}
            onChangeText={value => {
              setCode(value.replace(/\D/g, '').slice(0, CODE_LENGTH));
              setError(null);
            }}
            keyboardType="number-pad"
            maxLength={CODE_LENGTH}
            textContentType="oneTimeCode"
            style={styles.hiddenInput}
            autoFocus
            editable={!expired}
          />
        </>
      ) : (
        <View style={styles.recoveryField}>
          <TextInput
            value={code}
            onChangeText={value => {
              setCode(value.toUpperCase());
              setError(null);
            }}
            placeholder={t('m.mfaScreen.xxxxxXxxxx')}
            placeholderTextColor="#8A97AA"
            autoCapitalize="characters"
            autoCorrect={false}
            style={styles.recoveryInput}
            editable={!expired}
          />
        </View>
      )}

      {error ? <Text style={styles.errorText}>{error}</Text> : null}

      <Text style={[styles.countdown, expired && styles.countdownExpired]}>
        {expired ? t('m.mfaScreen.thisVerificationSessionHasExpired') : `Expires in ${formatSeconds(secondsLeft)}`}
      </Text>

      <PrimaryAuthButton
        title={t('m.mfaScreen.verifyAndContinue')}
        icon="shield-checkmark-outline"
        loading={loading}
        disabled={!isValid || expired}
        onPress={submitMfa}
      />

      {canUseRecoveryCode ? (
        <Pressable onPress={toggleRecoveryMode} style={styles.switchMode}>
          <Text style={styles.switchModeText}>
            {useRecoveryCode ? t('m.mfaScreen.useAuthenticatorCodeInstead') : t('m.mfaScreen.useARecoveryCodeInstead')}
          </Text>
        </Pressable>
      ) : null}

      {canUsePush ? (
        <Pressable onPress={() => setMode('push')} style={styles.switchMode}>
          <Text style={styles.switchModeText}>{t('m.mfaScreen.approveOnAnotherDeviceInstead')}</Text>
        </Pressable>
      ) : null}

      <Pressable onPress={cancel} style={styles.cancel}>
        <Text style={styles.cancelText}>{t('m.mfaScreen.cancelAndReturnToLogin')}</Text>
      </Pressable>
    </AuthScreenShell>
  );
}

function formatSeconds(total: number): string {
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

const styles = StyleSheet.create({
  codeRow: {flexDirection: 'row', justifyContent: 'space-between', marginBottom: 18},
  codeBox: {
    width: 43,
    height: 55,
    borderRadius: 14,
    borderWidth: 1.4,
    borderColor: '#D4DEEC',
    backgroundColor: '#FAFCFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  codeBoxActive: {borderColor: '#2878FF', backgroundColor: '#EEF5FF'},
  codeDigit: {color: '#17355E', fontSize: 22, fontWeight: '900'},
  hiddenInput: {position: 'absolute', width: 1, height: 1, opacity: 0},
  recoveryField: {marginBottom: 18},
  recoveryInput: {
    minHeight: 58,
    paddingHorizontal: 16,
    borderWidth: 1.2,
    borderColor: '#D4DDEB',
    borderRadius: 16,
    backgroundColor: '#FFFFFF',
    color: '#132B4D',
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: 1.5,
    textAlign: 'center',
  },
  errorText: {marginBottom: 10, color: '#DF4B4B', fontSize: 13, fontWeight: '700', textAlign: 'center'},
  countdown: {marginBottom: 16, color: '#74839A', fontSize: 12.5, fontWeight: '600', textAlign: 'center'},
  countdownExpired: {color: '#DF4B4B', fontWeight: '800'},
  switchMode: {marginTop: 18, alignItems: 'center'},
  switchModeText: {color: '#1760E8', fontSize: 13.5, fontWeight: '800'},
  cancel: {marginTop: 16, alignItems: 'center'},
  cancelText: {color: '#8A97AA', fontSize: 13, fontWeight: '700'},
  pushBox: {alignItems: 'center', paddingVertical: 20, marginBottom: 8},
  pushTitle: {marginTop: 16, color: '#17355E', fontSize: 17, fontWeight: '900', textAlign: 'center'},
  pushBody: {marginTop: 6, color: '#6F7F96', fontSize: 13, textAlign: 'center'},
});
