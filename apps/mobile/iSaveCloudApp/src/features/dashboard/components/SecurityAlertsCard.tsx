import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import type {DashboardAlert} from '../dashboard.service';
import {useI18n} from '../../../i18n/I18nProvider';

type Props = {alerts: DashboardAlert[]};

function severityColor(severity: DashboardAlert['severity']): string {
  if (severity === 'CRITICAL') return '#EF4444';
  if (severity === 'WARNING') return '#F59E0B';
  return '#2563ff';
}

export function SecurityAlertsCard({alerts}: Props): React.JSX.Element {
  const {t} = useI18n();
  if (alerts.length === 0) {
    return (
      <View style={styles.emptyCard}>
        <Text style={styles.emptyText}>{t('m.securityAlertsCard.noSecurityAlertsYourAccount')}</Text>
      </View>
    );
  }

  return (
    <View>
      {alerts.map(alert => (
        <View key={alert.id} style={styles.row}>
          <View style={[styles.dot, {backgroundColor: severityColor(alert.severity)}]} />
          <View style={styles.copy}>
            <Text style={styles.title}>{alert.title}</Text>
            <Text style={styles.time}>{new Date(alert.createdAt).toLocaleString()}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  emptyCard: {padding: 14, borderRadius: 14, backgroundColor: '#f0fdf4', borderColor: '#bbf7d0', borderWidth: 1},
  emptyText: {color: '#166534', fontSize: 13, fontWeight: '700'},
  row: {flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 9, borderBottomColor: '#e2e8f0', borderBottomWidth: 1},
  dot: {width: 9, height: 9, borderRadius: 5, marginTop: 5},
  copy: {flex: 1},
  title: {color: '#061b46', fontSize: 14, fontWeight: '800'},
  time: {marginTop: 2, color: '#64748b', fontSize: 11.5, fontWeight: '600'},
});
