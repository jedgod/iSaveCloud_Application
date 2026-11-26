import React, {useEffect, useMemo, useState} from 'react';
import {ActivityIndicator, Pressable, StyleSheet, Text, View} from 'react-native';
import {getActivityLog, type ActivityLogItem} from './mobileModules.service';
import {useI18n} from '../../i18n/I18nProvider';

type Props = {
  token: string;
};

export default function ActivityScreen({token}: Props): React.JSX.Element {
  const {t} = useI18n();
  const [items, setItems] = useState<ActivityLogItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');

  async function load() {
    setLoading(true);
    setMessage('');
    try {
      setItems(await getActivityLog(token));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t('m.activityScreen.unableToLoadActivityLog'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const warnings = useMemo(
    () => items.filter(item => item.severity !== 'info').length,
    [items],
  );

  return (
    <View style={styles.stack}>
      <View style={styles.rowBetween}>
        <View>
          <Text style={styles.eyebrow}>{t('m.activityScreen.securityAudit')}</Text>
          <Text style={styles.heading}>{t('web.files.activityLog')}</Text>
        </View>
        <ActionLink label={t('web.advanced.refresh')} onPress={load} />
      </View>
      <Text style={styles.body}>
        {t('m.activityScreen.tamperAwareRecordOfSign')}
      </Text>

      <View style={styles.summary}>
        <Summary label={t('m.activityScreen.events')} value={items.length} />
        <Summary label={t('m.activityScreen.warnings')} value={warnings} />
        <Summary label={t('m.activityScreen.synced')} value="Live" />
      </View>

      {loading ? <ActivityIndicator color="#2563ff" /> : null}
      {message ? <Text style={styles.message}>{message}</Text> : null}

      {items.map((item, index) => (
        <View key={item.id} style={styles.timelineRow}>
          <View style={styles.timelineRail}>
            <View style={[styles.dot, item.severity !== 'info' && styles.warningDot]}>
              <Text style={styles.dotText}>{labelFor(item.type)}</Text>
            </View>
            {index < items.length - 1 ? <View style={styles.line} /> : null}
          </View>
          <View style={styles.eventCard}>
            <View style={styles.rowBetween}>
              <Text style={styles.eventTitle}>{item.title}</Text>
              <Text
                style={[
                  styles.severity,
                  item.severity !== 'info' && styles.warningSeverity,
                ]}>
                {item.severity.toUpperCase()}
              </Text>
            </View>
            <Text style={styles.eventDesc}>{item.description}</Text>
            <Text style={styles.time}>{new Date(item.createdAt).toLocaleString()}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

function Summary({label, value}: {label: string; value: string | number}) {
  return (
    <View style={styles.summaryItem}>
      <Text style={styles.summaryLabel}>{label}</Text>
      <Text style={styles.summaryValue}>{value}</Text>
    </View>
  );
}

function ActionLink({label, onPress}: {label: string; onPress: () => void}) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({pressed}) => pressed && styles.pressed}>
      <Text style={styles.actionLink}>{label}</Text>
    </Pressable>
  );
}

function labelFor(type: string) {
  if (type === 'device') return 'DV';
  if (type === 'location') return 'LC';
  if (type === 'lock') return 'LK';
  if (type === 'warning') return 'WA';
  if (type === 'file') return 'FL';
  if (type === 'trigger') return 'TR';
  return 'OK';
}

const styles = StyleSheet.create({
  stack: {
    gap: 12,
  },
  rowBetween: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between',
  },
  eyebrow: {
    color: '#0f56ff',
    fontSize: 12,
    fontWeight: '900',
    textTransform: 'uppercase',
  },
  heading: {
    color: '#061b46',
    fontSize: 24,
    fontWeight: '900',
  },
  body: {
    color: '#42577a',
    fontSize: 15,
    lineHeight: 22,
  },
  actionLink: {
    color: '#0f56ff',
    fontWeight: '900',
  },
  pressed: {
    opacity: 0.75,
  },
  summary: {
    borderColor: '#d2def1',
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    padding: 14,
  },
  summaryItem: {
    flex: 1,
  },
  summaryLabel: {
    color: '#64748b',
    fontSize: 11,
    fontWeight: '900',
    textTransform: 'uppercase',
  },
  summaryValue: {
    color: '#061b46',
    fontSize: 22,
    fontWeight: '900',
    marginTop: 4,
  },
  message: {
    backgroundColor: '#eff6ff',
    borderRadius: 12,
    color: '#0f3fb6',
    fontWeight: '800',
    padding: 12,
  },
  timelineRow: {
    alignItems: 'stretch',
    flexDirection: 'row',
  },
  timelineRail: {
    alignItems: 'center',
    width: 38,
  },
  dot: {
    alignItems: 'center',
    backgroundColor: '#2563ff',
    borderRadius: 16,
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  warningDot: {
    backgroundColor: '#f59e0b',
  },
  dotText: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: '900',
  },
  line: {
    backgroundColor: '#d2def1',
    flex: 1,
    width: 2,
  },
  eventCard: {
    borderColor: '#d2def1',
    borderRadius: 16,
    borderWidth: 1,
    flex: 1,
    marginBottom: 12,
    padding: 14,
  },
  eventTitle: {
    color: '#061b46',
    flex: 1,
    fontSize: 16,
    fontWeight: '900',
  },
  severity: {
    backgroundColor: '#dbeafe',
    borderRadius: 999,
    color: '#0f56ff',
    fontSize: 10,
    fontWeight: '900',
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  warningSeverity: {
    backgroundColor: '#fef3c7',
    color: '#92400e',
  },
  eventDesc: {
    color: '#42577a',
    lineHeight: 20,
    marginTop: 8,
  },
  time: {
    color: '#64748b',
    fontSize: 12,
    marginTop: 10,
  },
});
