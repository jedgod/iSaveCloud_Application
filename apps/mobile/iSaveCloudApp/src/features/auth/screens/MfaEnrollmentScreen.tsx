import React, {useState} from 'react';
import {Alert, Image, Pressable, StyleSheet, Text, View} from 'react-native';
import {Ionicons} from '@expo/vector-icons';

import {AuthScreenShell} from '../components/AuthScreenShell';
import {AuthTextField} from '../components/AuthTextField';
import {PrimaryAuthButton} from '../components/PrimaryAuthButton';
import {confirmMfaEnrollment, startMfaEnrollment, type MfaEnrollStart} from '../mfa.service';
import {useI18n} from '../../../i18n/I18nProvider';

type Stage = 'password' | 'scan' | 'confirm' | 'recovery-codes';

type Props = {
  token: string;
  onBack: () => void;
  onEnabled: () => void;
};

export default function MfaEnrollmentScreen({token, onBack, onEnabled}: Props): React.JSX.Element {
  const {t} = useI18n();
  const [stage, setStage] = useState<Stage>('password');
  const [password, setPassword] = useState('');
  const [enrollment, setEnrollment] = useState<MfaEnrollStart | null>(null);
  const [code, setCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);

  async function beginEnrollment() {
    if (!password) return;

    setLoading(true);
    try {
      const result = await startMfaEnrollment(token, password);
      setEnrollment(result);
      setStage('scan');
    } catch (error) {
      Alert.alert(t('m.mfaEnrollmentScreen.unableToStartSetup'), error instanceof Error ? error.message : t('m.createAccountScreen.pleaseTryAgain'));
    } finally {
      setLoading(false);
    }
  }

  async function confirmCode() {
    if (code.length !== 6) return;

    setLoading(true);
    try {
      const result = await confirmMfaEnrollment(token, code);
      setRecoveryCodes(result.recoveryCodes);
      setStage('recovery-codes');
    } catch (error) {
      Alert.alert(t('m.mfaEnrollmentScreen.invalidCode'), error instanceof Error ? error.message : t('m.createAccountScreen.pleaseTryAgain'));
    } finally {
      setLoading(false);
    }
  }

  if (stage === 'password') {
    return (
      <AuthScreenShell
        title={t('m.mfaEnrollmentScreen.enableTwoStepVerification')}
        subtitle={t('m.mfaEnrollmentScreen.confirmYourPasswordToGenerate')}
        icon="lock-closed-outline"
        onBack={onBack}>
        <AuthTextField
          label={t('m.mfaEnrollmentScreen.currentPassword')}
          icon="lock-closed-outline"
          placeholder={t('auth.passwordPlaceholder')}
          value={password}
          onChangeText={setPassword}
          isPassword
        />

        <PrimaryAuthButton title={t('web.advanced.continue')} icon="arrow-forward" loading={loading} disabled={!password} onPress={beginEnrollment} />
      </AuthScreenShell>
    );
  }

  if (stage === 'scan' && enrollment) {
    return (
      <AuthScreenShell
        title={t('m.mfaEnrollmentScreen.scanWithAnAuthenticatorApp')}
        subtitle={t('m.mfaEnrollmentScreen.useGoogleAuthenticatorAuthyOr')}
        icon="qr-code-outline"
        onBack={() => setStage('password')}>
        <View style={styles.qrWrap}>
          <Image source={{uri: enrollment.qrDataUrl}} style={styles.qrImage} resizeMode="contain" />
        </View>

        <Text style={styles.manualLabel}>{t('m.mfaEnrollmentScreen.canTScanEnterThis')}</Text>
        <Text selectable style={styles.manualKey}>
          {enrollment.manualKey}
        </Text>

        <Text style={[styles.manualLabel, styles.confirmLabel]}>{t('m.mfaEnrollmentScreen.enterThe6DigitCode')}</Text>

        <View style={styles.codeRow}>
          <AuthTextField
            label={t('m.mfaEnrollmentScreen.verificationCode')}
            icon="keypad-outline"
            placeholder="123456"
            value={code}
            onChangeText={value => setCode(value.replace(/\D/g, '').slice(0, 6))}
            keyboardType="number-pad"
            maxLength={6}
          />
        </View>

        <PrimaryAuthButton
          title={t('m.mfaEnrollmentScreen.confirmAndEnable')}
          icon="shield-checkmark-outline"
          loading={loading}
          disabled={code.length !== 6}
          onPress={confirmCode}
        />
      </AuthScreenShell>
    );
  }

  return (
    <AuthScreenShell
      title={t('m.mfaEnrollmentScreen.saveYourRecoveryCodes')}
      subtitle={t('m.mfaEnrollmentScreen.eachCodeCanBeUsed')}
      icon="key-outline">
      <View style={styles.codesBox}>
        {recoveryCodes.map(item => (
          <Text key={item} selectable style={styles.codeItem}>
            {item}
          </Text>
        ))}
      </View>

      <View style={styles.warning}>
        <Ionicons name="alert-circle-outline" size={20} color="#B26A00" />
        <Text style={styles.warningText}>{t('m.mfaEnrollmentScreen.theseCodesAreShownOnly')}</Text>
      </View>

      <PrimaryAuthButton title={t('m.mfaEnrollmentScreen.done')} icon="checkmark" onPress={onEnabled} />
    </AuthScreenShell>
  );
}

const styles = StyleSheet.create({
  qrWrap: {alignItems: 'center', marginBottom: 16},
  qrImage: {width: 220, height: 220, borderRadius: 16, backgroundColor: '#F0F6FF'},
  manualLabel: {color: '#6C7C93', fontSize: 12.5, fontWeight: '700', textAlign: 'center'},
  manualKey: {
    marginTop: 8,
    marginBottom: 18,
    color: '#17355E',
    fontSize: 16,
    fontWeight: '900',
    letterSpacing: 1,
    textAlign: 'center',
  },
  confirmLabel: {marginBottom: 10},
  codeRow: {marginTop: 4},
  codesBox: {padding: 16, borderRadius: 18, backgroundColor: '#F0F6FF', borderWidth: 1, borderColor: '#D6E4F8', marginBottom: 16},
  codeItem: {color: '#17355E', fontSize: 16, fontWeight: '800', letterSpacing: 1, paddingVertical: 6, textAlign: 'center'},
  warning: {
    padding: 13,
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderRadius: 16,
    backgroundColor: '#FFF5E6',
    borderWidth: 1,
    borderColor: '#F3D5A5',
    marginBottom: 18,
  },
  warningText: {flex: 1, marginLeft: 10, color: '#8A5A13', fontSize: 12, lineHeight: 18, fontWeight: '600'},
});
