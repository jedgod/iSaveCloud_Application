import React, {useState} from 'react';
import {ActivityIndicator, Modal, Pressable, StyleSheet, Text, View} from 'react-native';
import {Ionicons} from '@expo/vector-icons';
import {AuthTextField} from './AuthTextField';
import {PrimaryAuthButton} from './PrimaryAuthButton';
import {useI18n} from '../../../i18n/I18nProvider';

type Props = {
  visible: boolean;
  loading: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (password: string, mfaCode?: string) => void;
  requireMfaCode?: boolean;
};

export function StepUpPasswordModal({visible, loading, error, onCancel, onConfirm, requireMfaCode = false}: Props): React.JSX.Element {
  const {t} = useI18n();
  const [password, setPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');

  function confirm() {
    if (!password) return;
    if (requireMfaCode && mfaCode.replace(/\s/g, '').length !== 6) return;
    onConfirm(password, requireMfaCode ? mfaCode.replace(/\s/g, '') : undefined);
  }

  function cancel() {
    setPassword('');
    setMfaCode('');
    onCancel();
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={cancel}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.iconWrap}>
            <Ionicons name="shield-checkmark-outline" size={26} color="#2878FF" />
          </View>

          <Text style={styles.title}>{t('m.stepUpPasswordModal.confirmItSYou')}</Text>
          <Text style={styles.subtitle}>{t('m.stepUpPasswordModal.thisActionNeedsARecent')}</Text>

          <AuthTextField
            label={t('login.password')}
            icon="lock-closed-outline"
            placeholder={t('auth.passwordPlaceholder')}
            value={password}
            onChangeText={setPassword}
            isPassword
            autoFocus
          />

          {requireMfaCode ? (
            <AuthTextField
              label="Authenticator code"
              icon="keypad-outline"
              placeholder="6-digit code"
              value={mfaCode}
              onChangeText={setMfaCode}
              keyboardType="number-pad"
            />
          ) : null}

          {error ? <Text style={styles.error}>{error}</Text> : null}

          {loading ? (
            <ActivityIndicator color="#2878FF" style={styles.loading} />
          ) : (
            <PrimaryAuthButton title={t('m.stepUpPasswordModal.confirm')} icon="arrow-forward" disabled={!password} onPress={confirm} />
          )}

          <Pressable onPress={cancel} style={styles.cancel} disabled={loading}>
            <Text style={styles.cancelText}>{t('web.advanced.cancel')}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {flex: 1, backgroundColor: 'rgba(2, 11, 24, 0.72)', alignItems: 'center', justifyContent: 'center', padding: 24},
  card: {
    width: '100%',
    maxWidth: 380,
    borderRadius: 24,
    backgroundColor: '#FFFFFF',
    padding: 22,
  },
  iconWrap: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EAF2FF',
    alignSelf: 'center',
  },
  title: {marginTop: 14, color: '#17355E', fontSize: 19, fontWeight: '900', textAlign: 'center'},
  subtitle: {marginTop: 6, marginBottom: 16, color: '#6F7F96', fontSize: 13, lineHeight: 19, textAlign: 'center'},
  error: {marginTop: -8, marginBottom: 12, color: '#DF4B4B', fontSize: 12.5, fontWeight: '700', textAlign: 'center'},
  loading: {marginTop: 6},
  cancel: {marginTop: 14, alignItems: 'center'},
  cancelText: {color: '#8A97AA', fontSize: 13.5, fontWeight: '700'},
});
