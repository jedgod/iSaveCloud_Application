import {Ionicons} from '@expo/vector-icons';
import {LinearGradient} from 'expo-linear-gradient';
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {setOfflineDeviceId} from '../../offline/syncQueue';
import {apiRequest} from '../../services/api';
import {runBackup} from './backup.service';
import {useI18n} from '../../i18n/I18nProvider';

type Props = {
  token: string;
  onActivity?: (message: string) => void;
  onBack?: () => void;
  onNavigate?: (route: 'dashboard' | 'devices' | 'recovery' | 'family' | 'more') => void;
};

type Device = {
  id: string;
  name: string;
  status?: string;
  trustStatus?: string;
  healthStatus?: string;
  batteryLevel?: number | null;
  networkType?: string | null;
  lastSeenAt?: string | null;
};

type Backup = {
  id: string;
  backupType: string;
  status: string;
  createdAt?: string;
  sizeBytes?: number;
  deviceId?: string;
};

const theme = {
  background: '#020B17',
  backgroundDeep: '#010712',
  surface: '#091629',
  surfaceElevated: '#0D1D33',
  surfaceMuted: '#172239',
  border: '#1D3554',
  borderBright: '#2459B8',
  primary: '#1D68FF',
  primaryBright: '#3A86FF',
  primaryMuted: '#123A78',
  text: '#FFFFFF',
  textSecondary: '#B8C5D9',
  textMuted: '#8392AA',
  success: '#16D98A',
  successSoft: '#073B2D',
  warning: '#FFB000',
  warningSoft: '#3A2908',
  danger: '#FF5148',
  purpleSoft: '#2D1744',
  orangeSoft: '#3B2804',
  cyan: '#23D7F0',
} as const;

type Usage = {
  plan: string;
  entitlementStatus: string;
  totalBytes: number;
  usedBytes: number;
  reservedBytes: number;
  availableBytes: number;
  overQuota: boolean;
};

const EMPTY_USAGE: Usage = {
  plan: 'free',
  entitlementStatus: 'EXPIRED',
  totalBytes: 0,
  usedBytes: 0,
  reservedBytes: 0,
  availableBytes: 0,
  overQuota: false,
};

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0 MB';
  if (value < 1024 ** 3) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  return `${(value / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

export default function AutoBackupScreen({
  token,
  onActivity,
  onBack,
  onNavigate,
}: Props): React.JSX.Element {
  const {t} = useI18n();
  const [devices, setDevices] = useState<Device[]>([]);
  const [backups, setBackups] = useState<Backup[]>([]);
  const [usage, setUsage] = useState<Usage>(EMPTY_USAGE);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState('');

    const selectedDevice = useMemo(() => devices.find(device => String(device.trustStatus || '').toLowerCase() === 'verified') ?? devices[0], [devices]);

  const refresh = useCallback(async () => {
    setLoading(true);
    setMessage('');
    try {
      const [deviceRows, backupRows, usageRow] = await Promise.all([
        apiRequest<Device[]>('/devices', {token}),
        apiRequest<Backup[]>('/backups', {token}),
        apiRequest<Usage>('/storage/usage', {token}),
      ]);
      setDevices(deviceRows);
      setBackups(backupRows);
      setUsage(usageRow);
    } catch (reason) {
      setMessage(
        reason instanceof Error ? reason.message : t('m.autoBackupScreen.backupServiceIsUnavailable'),
      );
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!selectedDevice?.id) {
      return;
    }
    void setOfflineDeviceId(selectedDevice.id);
  }, [selectedDevice?.id]);

  async function queueBackup(): Promise<void> {
    if (!selectedDevice) {
      setMessage(t('m.autoBackupScreen.registerAndVerifyADevice'));
      return;
    }

    setSubmitting(true);
    setMessage('');
    try {
      const result = await runBackup({
        token,
        deviceId: selectedDevice.id,
        snapshotPayload: {
          usage,
          selectedDevice,
          visibleSnapshotIds: backups.slice(0, 10).map(item => item.id),
          requestedFrom: 'AutoBackupScreen',
        },
        onProgress: setMessage,
      });
      setMessage(t('m.autoBackupScreen.encryptedBackupUploadedAndVerified'));
      onActivity?.(
        `Backup completed for ${selectedDevice.name} (${result.backupId})`,
      );
      await refresh();
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : t('m.autoBackupScreen.unableToRunTheBackup'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl refreshing={loading} onRefresh={() => void refresh()} />
      }>
      <View style={styles.hero}>
        <Text style={styles.eyebrow}>{t('m.autoBackupScreen.aes256GcmStreaming')}</Text>
        <Text style={styles.title}>{t('m.autoBackupScreen.encryptedBackupCenter')}</Text>
        <Text style={styles.body}>
          {t('m.autoBackupScreen.liveDeviceQuotaSnapshotAnd')}
        </Text>
      </View>

      <View style={styles.grid}>
        <Metric label={t('web.advanced.plan')} value={usage.plan.toUpperCase()} />
        <Metric label={t('web.advanced.available')} value={formatBytes(usage.availableBytes)} />
        <Metric label={t('web.backup.used')} value={formatBytes(usage.usedBytes)} />
        <Metric label={t('web.advanced.snapshots')} value={String(backups.length)} />
      </View>

      <View style={styles.panel}>
        <Text style={styles.panelTitle}>{t('m.autoBackupScreen.backupSource')}</Text>
        <Text style={styles.deviceName}>
          {selectedDevice?.name ?? t('m.autoBackupScreen.noRegisteredDevice')}
        </Text>
        <Text style={styles.body}>
          {selectedDevice
            ? `Status: ${selectedDevice.status ?? 'unknown'} · Trust: ${
                selectedDevice.trustStatus ?? 'pending'
              }`
            : t('m.autoBackupScreen.openMyDevicesAndComplete')}
        </Text>
        <Pressable
          accessibilityRole="button"
          disabled={
            submitting ||
            !selectedDevice ||
            usage.entitlementStatus !== 'ACTIVE' ||
            usage.overQuota
          }
          onPress={() => void queueBackup()}
          style={({pressed}) => [
            styles.button,
            (submitting ||
              !selectedDevice ||
              usage.entitlementStatus !== 'ACTIVE' ||
              usage.overQuota) && styles.disabled,
            pressed && styles.pressed,
          ]}>
          {submitting ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.buttonText}>{t('m.autoBackupScreen.runEncryptedBackup')}</Text>
          )}
        </Pressable>
        {usage.entitlementStatus !== 'ACTIVE' ? (
          <Text style={styles.warning}>
            {t('m.autoBackupScreen.anActivePaidBackupEntitlement')}
          </Text>
        ) : null}
        {message ? <Text style={styles.message}>{message}</Text> : null}
      </View>

      <View style={styles.panel}>
        <Text style={styles.panelTitle}>{t('m.autoBackupScreen.recentSnapshots')}</Text>
        {backups.slice(0, 5).map(item => (
          <View key={item.id} style={styles.row}>
            <View>
              <Text style={styles.rowTitle}>{item.backupType} backup</Text>
              <Text style={styles.rowMeta}>
                {item.createdAt
                  ? new Date(item.createdAt).toLocaleString()
                  : t('m.autoBackupScreen.pendingTimestamp')}
              </Text>
            </View>
            <Text style={styles.status}>{item.status}</Text>
          </View>
        ))}
        {!backups.length && !loading ? (
          <Text style={styles.body}>{t('m.autoBackupScreen.noBackupSnapshotsYet')}</Text>
        ) : null}
      </View>
    </ScrollView>
  );
}

function Metric({label, value}: {label: string; value: string}): React.JSX.Element {
  return (
    <View style={styles.metric}>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text style={styles.metricValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  body: {color: '#526786', fontSize: 14, lineHeight: 21, marginTop: 6},
  button: {
    alignItems: 'center',
    backgroundColor: '#2563ff',
    borderRadius: 14,
    justifyContent: 'center',
    marginTop: 16,
    minHeight: 52,
    paddingHorizontal: 16,
  },
  buttonText: {color: '#fff', fontWeight: '900'},
  content: {gap: 14, paddingBottom: 20},
  deviceName: {color: '#071836', fontSize: 20, fontWeight: '900'},
  disabled: {opacity: 0.45},
  eyebrow: {color: '#a7f3d0', fontSize: 11, fontWeight: '900', letterSpacing: 1.4},
  grid: {flexDirection: 'row', flexWrap: 'wrap', gap: 10},
  hero: {backgroundColor: '#082f6f', borderRadius: 20, padding: 18},
  message: {
    backgroundColor: '#eef4ff',
    borderRadius: 12,
    color: '#17376b',
    fontWeight: '700',
    marginTop: 12,
    padding: 12,
  },
  metric: {
    backgroundColor: '#fff',
    borderColor: '#c9d8f0',
    borderRadius: 16,
    borderWidth: 1,
    flexBasis: '47%',
    flexGrow: 1,
    padding: 14,
  },
  metricLabel: {
    color: '#64748b',
    fontSize: 11,
    fontWeight: '900',
    textTransform: 'uppercase',
  },
  metricValue: {color: '#071836', fontSize: 20, fontWeight: '900', marginTop: 5},
  panel: {
    backgroundColor: '#fff',
    borderColor: '#c9d8f0',
    borderRadius: 20,
    borderWidth: 1,
    padding: 17,
  },
  panelTitle: {color: '#0f3fb6', fontSize: 19, fontWeight: '900', marginBottom: 10},
  pressed: {opacity: 0.75},
  row: {
    alignItems: 'center',
    borderTopColor: '#e2e8f0',
    borderTopWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 12,
  },
  rowMeta: {color: '#64748b', fontSize: 12, marginTop: 3},
  rowTitle: {color: '#071836', fontWeight: '900'},
  status: {color: '#0f56ff', fontSize: 11, fontWeight: '900'},
  title: {color: '#fff', fontSize: 25, fontWeight: '900', marginTop: 6},
  warning: {color: '#b45309', fontSize: 13, fontWeight: '700', lineHeight: 19, marginTop: 10},
});
