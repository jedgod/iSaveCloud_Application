import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {Ionicons} from '@expo/vector-icons';
import type {DetectedDevice} from '../onboarding.types';
import {useI18n} from '../../../i18n/I18nProvider';

type Props = {device: DetectedDevice};

export function DeviceSummaryCard({device}: Props): React.JSX.Element {
  const {t} = useI18n();
  return (
    <View style={styles.card}>
      <View style={styles.icon}>
        <Ionicons name="phone-portrait-outline" size={29} color="#FFFFFF" />
      </View>

      <View style={styles.copy}>
        <Text style={styles.name}>{device.deviceName}</Text>

        <Text style={styles.meta}>{[device.brand, device.modelName].filter(Boolean).join(' ') || t('m.deviceSummaryCard.detectedMobileDevice')}</Text>

        <Text style={styles.meta}>{[device.osName, device.osVersion].filter(Boolean).join(' ')}</Text>

        <View style={styles.statusRow}>
          <View style={styles.statusDot} />
          <Text style={styles.statusText}>{t('m.deviceSummaryCard.deviceDetectedSecurely')}</Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {padding: 16, flexDirection: 'row', borderRadius: 22, backgroundColor: '#F0F6FF', borderWidth: 1, borderColor: '#D8E5F7'},
  icon: {width: 54, height: 54, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: '#2878FF'},
  copy: {flex: 1, marginLeft: 14},
  name: {color: '#17355E', fontSize: 16, fontWeight: '900'},
  meta: {marginTop: 4, color: '#6B7B92', fontSize: 12.5, lineHeight: 17},
  statusRow: {marginTop: 8, flexDirection: 'row', alignItems: 'center'},
  statusDot: {width: 8, height: 8, marginRight: 7, borderRadius: 4, backgroundColor: '#18C96E'},
  statusText: {color: '#208B58', fontSize: 12, fontWeight: '700'},
});
