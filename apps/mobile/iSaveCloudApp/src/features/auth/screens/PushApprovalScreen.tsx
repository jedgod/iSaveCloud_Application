import React, {useEffect, useState} from 'react';
import {ActivityIndicator, Alert, Pressable, StyleSheet, Text, View} from 'react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import {Ionicons} from '@expo/vector-icons';

import {approvePushMfa, denyPushMfa, getPushChallengeDetails, type PushChallengeDetails} from '../pushMfa.service';
import {getPushDeviceId} from '../../../security/pushDeviceRegistry';
import {useI18n} from '../../../i18n/I18nProvider';

type Props = {
  token: string;
  challengeId: string;
  onComplete: () => void;
};

export default function PushApprovalScreen({token, challengeId, onComplete}: Props): React.JSX.Element {
  const {t} = useI18n();
  const [details, setDetails] = useState<PushChallengeDetails | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    getPushChallengeDetails(token, challengeId)
      .then(setDetails)
      .catch(error => setLoadError(error instanceof Error ? error.message : t('m.pushApprovalScreen.unableToLoadThisRequest')));
  }, [token, challengeId]);

  async function approve() {
    setLoading(true);

    try {
      const auth = await LocalAuthentication.authenticateAsync({
        promptMessage: t('m.pushApprovalScreen.approveThisIsavecloudSignIn'),
        disableDeviceFallback: false,
      });

      if (!auth.success) return;

      const pushDeviceId = await getPushDeviceId();
      if (!pushDeviceId) {
        Alert.alert(t('m.pushApprovalScreen.pushApprovalUnavailable'), t('m.pushApprovalScreen.thisDeviceIsNotRegistered'));
        return;
      }

      await approvePushMfa(token, challengeId, pushDeviceId);
      Alert.alert(t('m.pushApprovalScreen.signInApproved'), t('m.pushApprovalScreen.theRequestingDeviceCanContinue'));
      onComplete();
    } catch (error) {
      Alert.alert(t('m.pushApprovalScreen.approvalFailed'), error instanceof Error ? error.message : t('m.createAccountScreen.pleaseTryAgain'));
    } finally {
      setLoading(false);
    }
  }

  async function deny() {
    setLoading(true);

    try {
      await denyPushMfa(token, challengeId);
      Alert.alert(t('m.mfaScreen.signInDenied'), t('m.pushApprovalScreen.theRequestWasBlocked'));
      onComplete();
    } catch (error) {
      Alert.alert(t('m.pushApprovalScreen.unableToDeny'), error instanceof Error ? error.message : t('m.createAccountScreen.pleaseTryAgain'));
    } finally {
      setLoading(false);
    }
  }

  if (loadError) {
    return (
      <View style={styles.screen}>
        <View style={styles.card}>
          <Text style={styles.title}>{t('m.pushApprovalScreen.requestUnavailable')}</Text>
          <Text style={styles.meta}>{loadError}</Text>
          <Pressable onPress={onComplete} style={styles.deny}>
            <Text style={styles.denyText}>{t('web.advanced.close')}</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  if (!details) {
    return (
      <View style={styles.screen}>
        <ActivityIndicator color="#2878FF" />
      </View>
    );
  }

  const expired = new Date(details.expiresAt).getTime() <= Date.now();
  const resolved = details.status !== 'PENDING' || expired;

  return (
    <View style={styles.screen}>
      <View style={styles.card}>
        <View style={styles.iconWrap}>
          <Ionicons name="shield-checkmark-outline" size={28} color="#2878FF" />
        </View>

        <Text style={styles.title}>{resolved ? t('m.pushApprovalScreen.thisRequestIsNoLonger') : t('m.pushApprovalScreen.approveNewSignIn')}</Text>

        <Text style={styles.meta}>{t('m.pushApprovalScreen.device')} {details.requestingDeviceName || t('m.pushApprovalScreen.unknownDevice')}</Text>
        <Text style={styles.meta}>{t('web.billingPageClient.ip')} {details.requestingIp || t('m.pushApprovalScreen.unavailable')}</Text>
        <Text style={styles.meta}>{t('web.deviceDetailsDrawer.location')} {details.requestingCountry || t('m.pushApprovalScreen.unavailable')}</Text>

        {!resolved ? (
          <>
            <Pressable disabled={loading} onPress={approve} style={styles.approve}>
              {loading ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.approveText}>{t('m.pushApprovalScreen.approve')}</Text>}
            </Pressable>

            <Pressable disabled={loading} onPress={deny} style={styles.deny}>
              <Text style={styles.denyText}>{t('m.pushApprovalScreen.deny')}</Text>
            </Pressable>
          </>
        ) : (
          <Pressable onPress={onComplete} style={styles.deny}>
            <Text style={styles.denyText}>{t('web.advanced.close')}</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#eef4ff', padding: 24},
  card: {width: '100%', maxWidth: 420, padding: 24, borderRadius: 24, backgroundColor: '#FFFFFF'},
  iconWrap: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EAF2FF',
    marginBottom: 14,
  },
  title: {color: '#17355E', fontSize: 21, fontWeight: '900'},
  meta: {marginTop: 10, color: '#65758C', fontSize: 14},
  approve: {
    marginTop: 24,
    minHeight: 56,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#2878FF',
  },
  approveText: {color: '#FFFFFF', fontSize: 16, fontWeight: '900'},
  deny: {
    marginTop: 12,
    minHeight: 56,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F1F4F8',
  },
  denyText: {color: '#B3261E', fontSize: 16, fontWeight: '900'},
});
