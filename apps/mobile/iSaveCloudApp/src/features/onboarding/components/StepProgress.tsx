import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {useI18n} from '../../../i18n/I18nProvider';

type Props = {current: number; total: number};

export function StepProgress({current, total}: Props): React.JSX.Element {
  const {t} = useI18n();
  const progress = Math.min(1, Math.max(0, current / total));

  return (
    <View>
      <View style={styles.row}>
        <Text style={styles.label}>{t('m.stepProgress.secureSetup')}</Text>
        <Text style={styles.count}>
          {current} of {total}
        </Text>
      </View>

      <View style={styles.track}>
        <View style={[styles.fill, {width: `${progress * 100}%`}]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {marginBottom: 8, flexDirection: 'row', justifyContent: 'space-between'},
  label: {color: '#BFCBE0', fontSize: 12, fontWeight: '700'},
  count: {color: '#71B9FF', fontSize: 12, fontWeight: '800'},
  track: {height: 7, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.12)', overflow: 'hidden'},
  fill: {height: '100%', borderRadius: 4, backgroundColor: '#2E7BFF'},
});
