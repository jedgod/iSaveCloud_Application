import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {useI18n} from '../../../i18n/I18nProvider';

type Props = {score: number};

function scoreColor(score: number): string {
  if (score >= 80) return '#18C96E';
  if (score >= 50) return '#F59E0B';
  return '#EF4444';
}

export function RecoveryScoreCard({score}: Props): React.JSX.Element {
  const {t} = useI18n();
  const color = scoreColor(score);

  return (
    <View style={styles.card}>
      <View>
        <Text style={styles.label}>{t('m.recoveryScoreCard.recoveryReadiness')}</Text>
        <Text style={[styles.score, {color}]}>{score}%</Text>
        <Text style={styles.hint}>
          {score >= 80 ? t('m.recoveryScoreCard.fullyProtected') : score >= 50 ? t('m.recoveryScoreCard.addMoreProtectionLayers') : t('m.recoveryScoreCard.completeSetupToImproveThis')}
        </Text>
      </View>

      <View style={styles.track}>
        <View style={[styles.fill, {width: `${score}%`, backgroundColor: color}]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {backgroundColor: '#ffffff', borderColor: '#c9d8f0', borderRadius: 20, borderWidth: 1, padding: 18},
  label: {color: '#5f7191', fontSize: 12, fontWeight: '900', textTransform: 'uppercase'},
  score: {marginTop: 6, fontSize: 34, fontWeight: '900'},
  hint: {marginTop: 4, color: '#42577a', fontSize: 13},
  track: {marginTop: 14, height: 10, borderRadius: 999, backgroundColor: '#e2e8f0', overflow: 'hidden'},
  fill: {height: '100%', borderRadius: 999},
});
