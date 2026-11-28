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
import {setOfflineDeviceId} from '../offline/syncQueue';
import {apiRequest} from '../services/api';
import {runBackup} from '../features/backup/backup.service';
import BackupFoldersCard from '../features/backup/BackupFoldersCard';
import BackupKeyCard from '../features/backup/BackupKeyCard';
import {listSources} from '../features/backup/backupSources';
import {runFolderBackup} from '../features/backup/remoteBackup';
import {useI18n} from '../i18n/I18nProvider';
import {AppBottomDock} from '../components/navigation/AppBottomNavigation';

type Route = 'dashboard' | 'devices' | 'recovery' | 'family' | 'more';

type Props = {
  token: string;
  onActivity?: (message: string) => void;
  onBack: () => void;
  onNavigate: (route: Route) => void;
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
  backupType?: string;
  status: string;
  createdAt?: string;
  sizeBytes?: number;
  deviceId?: string;
};

type Usage = {
  plan: string;
  entitlementStatus: string;
  totalBytes: number;
  usedBytes: number;
  reservedBytes: number;
  availableBytes: number;
  overQuota: boolean;
};

const colors = {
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

const EMPTY_USAGE: Usage = {
  plan: 'free',
  entitlementStatus: 'EXPIRED',
  totalBytes: 0,
  usedBytes: 0,
  reservedBytes: 0,
  availableBytes: 0,
  overQuota: false,
};

export function StorageBackupScreen({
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

  const selectedDevice = useMemo(
    () =>
      devices.find(
        device => String(device.trustStatus || '').toLowerCase() === 'verified',
      ) ?? devices[0],
    [devices],
  );

  const refresh = useCallback(
    async (manual = false) => {
      manual ? setRefreshing(true) : setLoading(true);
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
        setRefreshing(false);
      }
    },
    [token],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (selectedDevice?.id) void setOfflineDeviceId(selectedDevice.id);
  }, [selectedDevice?.id]);

  const usagePercent = useMemo(() => {
    if (usage.totalBytes <= 0) return 0;
    return Math.min(100, Math.round((usage.usedBytes / usage.totalBytes) * 100));
  }, [usage.totalBytes, usage.usedBytes]);
  const remainingPercent = Math.max(0, 100 - usagePercent);
  const canBackup =
    Boolean(selectedDevice) &&
    usage.entitlementStatus === 'ACTIVE' &&
    !usage.overQuota &&
    !submitting;

  async function queueBackup(): Promise<void> {
    if (!selectedDevice) {
      setMessage(t('m.autoBackupScreen.registerAndVerifyADevice'));
      return;
    }

    setSubmitting(true);
    setMessage('');
    try {
      // With folders chosen, back those up (the same path a desktop request uses). Without any, fall back to the small app snapshot this button always made.
      if ((await listSources()).length) {
        const run = await runFolderBackup({deviceId: selectedDevice.id, backupType: 'FULL', onProgress: (_percent, text) => setMessage(text)});
        const left = run.skipped.tooLarge + run.skipped.unreadable + run.skipped.overLimit;
        setMessage(`Backed up ${run.fileCount} file${run.fileCount === 1 ? '' : 's'}, encrypted${left ? `. ${left} file${left === 1 ? ' was' : 's were'} left out (too large, unreadable or over the run limit)` : ''}.`);
        onActivity?.(`Backup completed for ${selectedDevice.name} (${run.backupId})`);
        await refresh(true);
        return;
      }
      const result = await runBackup({
        token,
        deviceId: selectedDevice.id,
        snapshotPayload: {
          usage,
          selectedDevice,
          visibleSnapshotIds: backups.slice(0, 10).map(item => item.id),
          requestedFrom: 'StorageBackupScreen',
        },
        onProgress: setMessage,
      });
      setMessage(t('m.autoBackupScreen.encryptedBackupUploadedAndVerified'));
      onActivity?.(`Backup completed for ${selectedDevice.name} (${result.backupId})`);
      await refresh(true);
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : t('m.autoBackupScreen.unableToRunTheBackup'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <View style={styles.root}>
      <LinearGradient
        colors={[colors.background, colors.backgroundDeep]}
        style={StyleSheet.absoluteFill}
      />
      <SafeAreaView style={styles.safe}>
        <ScrollView
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl
              colors={[colors.primaryBright]}
              onRefresh={() => void refresh(true)}
              refreshing={refreshing}
              tintColor={colors.primaryBright}
            />
          }
          showsVerticalScrollIndicator={false}>
          <Pressable
            accessibilityRole="button"
            onPress={onBack}
            style={({pressed}) => [styles.backButton, pressed && styles.pressed]}>
            <Ionicons name="arrow-back" size={24} color={colors.primaryBright} />
            <Text style={styles.backText}>{t('web.advanced.back')}</Text>
          </Pressable>

          <Text style={styles.heading}>{t('m.storageBackupScreen.storageBackup')}</Text>
          <Text style={styles.subtitle}>
            {t('m.storageBackupScreen.encryptedSnapshotsQuotaAndDevice')}
          </Text>

          <BackupHero />

          <View style={styles.metricRow}>
            <MetricCard
              badge={usage.entitlementStatus === 'ACTIVE' ? 'Active' : 'Inactive'}
              badgeActive={usage.entitlementStatus === 'ACTIVE'}
              icon="calendar"
              iconBackground={colors.primary}
              label={t('m.storageBackupScreen.plan')}
              value={usage.plan.toUpperCase()}
            />
            <MetricCard
              footer={`${remainingPercent}% remaining`}
              icon="server"
              iconBackground={colors.successSoft}
              label={t('m.storageBackupScreen.available')}
              progress={remainingPercent}
              value={formatBytes(usage.availableBytes)}
            />
          </View>

          <View style={styles.metricRow}>
            <MetricCard
              footer={`${usagePercent}% used`}
              icon="pie-chart"
              iconBackground={colors.purpleSoft}
              label={t('m.storageBackupScreen.used')}
              progress={usagePercent}
              value={formatBytes(usage.usedBytes)}
            />
            <MetricCard
              footer={backups.length === 0 ? t('m.storageBackupScreen.noSnapshotsYet') : `${backups.length} saved`}
              icon="camera"
              iconBackground={colors.orangeSoft}
              label={t('m.storageBackupScreen.snapshots')}
              value={String(backups.length)}
            />
          </View>

          <BackupFoldersCard />

          <BackupKeyCard />

          <BackupSourceCard
            busy={submitting}
            canBackup={canBackup}
            onBackup={() => void queueBackup()}
            source={selectedDevice}
          />

          {usage.entitlementStatus !== 'ACTIVE' ? (
            <StatusMessage tone="warning">
              {t('m.autoBackupScreen.anActivePaidBackupEntitlement')}
            </StatusMessage>
          ) : null}
          {usage.overQuota ? (
            <StatusMessage tone="warning">
              {t('m.storageBackupScreen.backupQuotaIsFullFree')}
            </StatusMessage>
          ) : null}
          {message ? <StatusMessage>{message}</StatusMessage> : null}

          <SnapshotsList backups={backups.slice(0, 5)} devices={devices} />
        </ScrollView>

        <AppBottomDock activeTab="MORE" onChange={tab => onNavigate(tab.toLowerCase() as Route)} />

        {loading ? (
          <View style={styles.loading}>
            <ActivityIndicator size="large" color={colors.primaryBright} />
          </View>
        ) : null}
      </SafeAreaView>
    </View>
  );
}

function BackupHero(): React.JSX.Element {
  const {t} = useI18n();
  return (
    <LinearGradient colors={['#072A74', '#071B48', '#06162F']} style={styles.hero}>
      <View style={styles.heroCopy}>
        <Text style={styles.heroEyebrow}>{t('m.autoBackupScreen.aes256GcmStreaming')}</Text>
        <Text style={styles.heroTitle}>{t('m.autoBackupScreen.encryptedBackupCenter')}</Text>
        <Text style={styles.heroSubtitle}>
          {t('m.autoBackupScreen.liveDeviceQuotaSnapshotAnd')}
        </Text>
      </View>
      <View style={styles.heroVisual}>
        <LinearGradient colors={['#2A80FF', '#0B52E7']} style={styles.cloudCircle}>
          <Ionicons name="cloud" size={62} color="#53A7FF" />
          <View style={styles.heroShield}>
            <Ionicons name="shield-checkmark" size={39} color="#8BD8FF" />
          </View>
        </LinearGradient>
        <View style={styles.platformOuter}>
          <View style={styles.platformInner} />
        </View>
      </View>
    </LinearGradient>
  );
}

function MetricCard({
  badge,
  badgeActive,
  footer,
  icon,
  iconBackground,
  label,
  progress,
  value,
}: {
  badge?: string;
  badgeActive?: boolean;
  footer?: string;
  icon: keyof typeof Ionicons.glyphMap;
  iconBackground: string;
  label: string;
  progress?: number;
  value: string;
}): React.JSX.Element {
  return (
    <View style={styles.metricCard}>
      <View style={styles.metricTop}>
        <View style={[styles.metricIcon, {backgroundColor: iconBackground}]}>
          <Ionicons name={icon} size={17} color="#FFFFFF" />
        </View>
        <View style={styles.metricCopy}>
          <Text style={styles.metricLabel}>{label}</Text>
          <Text adjustsFontSizeToFit numberOfLines={1} style={styles.metricValue}>
            {value}
          </Text>
        </View>
        {badge ? (
          <View
            style={[
              styles.metricBadge,
              {backgroundColor: badgeActive ? colors.successSoft : '#3A1416'},
            ]}>
            <Text
              style={[
                styles.metricBadgeText,
                {color: badgeActive ? colors.success : colors.danger},
              ]}>
              {badge}
            </Text>
          </View>
        ) : null}
      </View>
      {progress != null ? (
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, {width: `${Math.max(0, progress)}%`}]} />
        </View>
      ) : null}
      {footer ? <Text style={styles.metricFooter}>{footer}</Text> : null}
    </View>
  );
}

function BackupSourceCard({
  busy,
  canBackup,
  onBackup,
  source,
}: {
  busy: boolean;
  canBackup: boolean;
  onBackup: () => void;
  source?: Device;
}): React.JSX.Element {
  const {t} = useI18n();
  return (
    <View style={styles.sourceCard}>
      <Text style={styles.sourceTitle}>{t('m.autoBackupScreen.backupSource')}</Text>
      <View style={styles.deviceRow}>
        <View style={styles.deviceIcon}>
          <Ionicons name="phone-portrait" size={24} color={colors.primaryBright} />
        </View>
        <View style={styles.deviceCopy}>
          <Text style={styles.deviceName}>{source?.name ?? t('m.autoBackupScreen.noRegisteredDevice')}</Text>
          <Text style={styles.deviceMeta}>
            {t('web.registerDevice.status')}{' '}
            <Text style={{color: isOnline(source?.status) ? colors.success : colors.danger}}>
              {formatState(source?.status, 'UNKNOWN')}
            </Text>
            {'  '}•{'  '}{t('m.storageBackupScreen.trust')}{' '}
            <Text
              style={{color: isVerified(source?.trustStatus) ? colors.success : colors.warning}}>
              {formatState(source?.trustStatus, 'pending verification')}
            </Text>
          </Text>
        </View>
      </View>

      <View style={styles.telemetryRow}>
        <Telemetry icon="time-outline" label={t('m.storageBackupScreen.lastSeen')} value={formatLastSeen(source?.lastSeenAt)} />
        <Telemetry
          icon="battery-half-outline"
          label={t('web.locationTimeline.battery')}
          value={source?.batteryLevel == null ? '—' : `${source.batteryLevel}%`}
        />
        <Telemetry icon="wifi-outline" label={t('web.backendControls.network')} value={source?.networkType || '—'} />
        <Telemetry
          icon="heart-outline"
          label={t('web.advanced.health')}
          value={formatState(source?.healthStatus, 'Unknown')}
        />
      </View>

      {!source ? (
        <View style={styles.notice}>
          <Ionicons name="information-circle" size={21} color={colors.warning} />
          <Text style={styles.noticeText}>
            {t('m.storageBackupScreen.openMyDevicesAndComplete')}
          </Text>
        </View>
      ) : null}

      <Pressable
        accessibilityRole="button"
        disabled={!canBackup}
        onPress={onBackup}
        style={({pressed}) => [
          styles.backupButtonWrap,
          pressed && canBackup && styles.pressed,
          !canBackup && styles.disabled,
        ]}>
        <LinearGradient colors={['#2D7BFF', '#005BFF']} style={styles.backupButton}>
          <View style={styles.backupShield}>
            {busy ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Ionicons name="shield-checkmark" size={20} color="#FFFFFF" />
            )}
          </View>
          <View style={styles.backupCopy}>
            <Text style={styles.backupTitle}>
              {busy ? t('m.storageBackupScreen.runningEncryptedBackup') : t('m.autoBackupScreen.runEncryptedBackup')}
            </Text>
            <Text style={styles.backupSubtitle}>{t('m.storageBackupScreen.secureEncryptedVerified')}</Text>
          </View>
          <Ionicons name="chevron-forward" size={29} color="#FFFFFF" />
        </LinearGradient>
      </Pressable>
    </View>
  );
}

function Telemetry({
  icon,
  label,
  value,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
}): React.JSX.Element {
  return (
    <View style={styles.telemetry}>
      <Ionicons name={icon} size={19} color={colors.textMuted} />
      <Text style={styles.telemetryLabel}>{label}</Text>
      <Text adjustsFontSizeToFit numberOfLines={1} style={styles.telemetryValue}>
        {value}
      </Text>
    </View>
  );
}

function SnapshotsList({backups, devices}: {backups: Backup[]; devices: Device[]}): React.JSX.Element {
  const {t} = useI18n();
  return (
    <View style={styles.snapshotsCard}>
      <View style={styles.snapshotsHeader}>
        <Text style={styles.snapshotsTitle}>{t('m.autoBackupScreen.recentSnapshots')}</Text>
        <Text style={styles.link}>{t('web.dashboard.viewAll')}</Text>
      </View>
      {backups.length === 0 ? (
        <View style={styles.emptySnapshotsRow}>
          <View style={styles.emptyIcon}>
            <Ionicons name="camera" size={32} color="#FFFFFF" />
          </View>
          <View style={styles.emptyCopy}>
            <Text style={styles.emptyTitle}>{t('m.storageBackupScreen.noSnapshotsYet')}</Text>
            <Text style={styles.emptyText}>{t('m.storageBackupScreen.yourEncryptedSnapshotsWillAppear')}</Text>
          </View>
        </View>
      ) : (
        backups.map(backup => (
          <View key={backup.id} style={styles.snapshotRow}>
            <View style={styles.snapshotIcon}>
              <Ionicons name="archive" size={24} color={colors.primaryBright} />
            </View>
            <View style={styles.snapshotCopy}>
              <Text style={styles.snapshotName}>
                {devices.find(device => device.id === backup.deviceId)?.name ||
                  `${backup.backupType || 'Encrypted'} backup`}
              </Text>
              <Text style={styles.snapshotMeta}>
                {formatBytes(backup.sizeBytes || 0)} •{' '}
                {backup.createdAt ? new Date(backup.createdAt).toLocaleString() : t('web.advanced.pending')}
              </Text>
            </View>
            <Text style={styles.snapshotStatus}>{backup.status}</Text>
          </View>
        ))
      )}
    </View>
  );
}

function StatusMessage({
  children,
  tone = 'info',
}: {
  children: React.ReactNode;
  tone?: 'info' | 'warning';
}): React.JSX.Element {
  return (
    <View style={[styles.statusMessage, tone === 'warning' && styles.warningMessage]}>
      <Ionicons
        name={tone === 'warning' ? 'warning-outline' : 'shield-checkmark-outline'}
        size={20}
        color={tone === 'warning' ? colors.warning : colors.primaryBright}
      />
      <Text style={styles.statusMessageText}>{children}</Text>
    </View>
  );
}

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0 MB';
  if (value < 1024 ** 3) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  return `${(value / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

function formatState(value: string | undefined, fallback: string): string {
  return String(value || fallback).replace(/_/g, ' ');
}

function isOnline(value: string | undefined): boolean {
  return String(value || '').toUpperCase() === 'ONLINE';
}

function isVerified(value: string | undefined): boolean {
  return String(value || '').toUpperCase() === 'VERIFIED';
}

function formatLastSeen(value?: string | null): string {
  if (!value) return 'Never';
  const elapsed = Date.now() - new Date(value).getTime();
  if (elapsed < 60_000) return 'Now';
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ago` : new Date(value).toLocaleDateString();
}

const styles = StyleSheet.create({
  root: {backgroundColor: colors.background, flex: 1},
  safe: {flex: 1},
  content: {gap: 10, paddingBottom: 100, paddingHorizontal: 16, paddingTop: 6},
  pressed: {opacity: 0.76},
  disabled: {opacity: 0.48},
  backButton: {alignItems: 'center', alignSelf: 'flex-start', backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 16, borderWidth: 1, flexDirection: 'row', minHeight: 52, paddingHorizontal: 15},
  backText: {color: colors.primaryBright, fontSize: 15, fontWeight: '900', marginLeft: 8},
  heading: {color: colors.text, fontSize: 24, fontWeight: '900'},
  subtitle: {color: colors.textSecondary, fontSize: 13, lineHeight: 18, marginTop: -4},
  hero: {alignItems: 'center', borderColor: colors.borderBright, borderRadius: 18, borderWidth: 1, flexDirection: 'row', minHeight: 112, overflow: 'hidden', padding: 14},
  heroCopy: {flex: 1, zIndex: 2},
  heroEyebrow: {color: colors.success, fontSize: 10.5, fontWeight: '900'},
  heroTitle: {color: colors.text, fontSize: 18, fontWeight: '900', lineHeight: 23, marginTop: 4},
  heroSubtitle: {color: colors.textSecondary, fontSize: 12, lineHeight: 17, marginTop: 4},
  heroVisual: {transform: [{scale: 0.62}], alignItems: 'center', height: 96, justifyContent: 'center', width: 92},
  cloudCircle: {alignItems: 'center', borderRadius: 48, elevation: 14, height: 96, justifyContent: 'center', shadowColor: colors.primaryBright, shadowOffset: {height: 10, width: 0}, shadowOpacity: 0.7, shadowRadius: 22, width: 120},
  heroShield: {alignItems: 'center', backgroundColor: 'rgba(26,103,255,0.96)', borderRadius: 18, bottom: -12, height: 56, justifyContent: 'center', position: 'absolute', width: 56},
  platformOuter: {alignItems: 'center', backgroundColor: 'rgba(30,104,255,0.23)', borderRadius: 75, bottom: 4, height: 46, justifyContent: 'center', position: 'absolute', width: 148},
  platformInner: {backgroundColor: 'rgba(14,52,130,0.65)', borderColor: colors.cyan, borderRadius: 62, borderWidth: 2, height: 34, width: 124},
  metricRow: {flexDirection: 'row', gap: 10},
  metricCard: {backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 16, borderWidth: 1, flex: 1, minHeight: 92, padding: 10},
  metricTop: {alignItems: 'center', flexDirection: 'row'},
  metricIcon: {alignItems: 'center', borderRadius: 17, height: 34, justifyContent: 'center', width: 34},
  metricCopy: {flex: 1, marginLeft: 10},
  metricLabel: {color: colors.textSecondary, fontSize: 11, fontWeight: '800'},
  metricValue: {color: colors.text, fontSize: 17, fontWeight: '900', marginTop: 5},
  metricBadge: {borderRadius: 999, paddingHorizontal: 8, paddingVertical: 6},
  metricBadgeText: {fontSize: 10, fontWeight: '900'},
  progressTrack: {backgroundColor: colors.surfaceMuted, borderRadius: 999, height: 5, marginTop: 8, overflow: 'hidden'},
  progressFill: {backgroundColor: colors.success, borderRadius: 999, height: '100%'},
  metricFooter: {color: colors.textSecondary, fontSize: 11, marginTop: 4},
  sourceCard: {backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 18, borderWidth: 1, padding: 12},
  sourceTitle: {color: colors.primaryBright, fontSize: 16, fontWeight: '900'},
  deviceRow: {alignItems: 'center', flexDirection: 'row', marginTop: 8},
  deviceIcon: {alignItems: 'center', backgroundColor: colors.primaryMuted, borderRadius: 12, height: 52, justifyContent: 'center', width: 48},
  deviceCopy: {flex: 1, marginLeft: 10},
  deviceName: {color: colors.text, fontSize: 17, fontWeight: '900'},
  deviceMeta: {color: colors.textSecondary, fontSize: 12, lineHeight: 16, marginTop: 3},
  telemetryRow: {flexDirection: 'row', gap: 5, marginTop: 8},
  telemetry: {alignItems: 'center', backgroundColor: colors.surfaceMuted, borderRadius: 12, flex: 1, minHeight: 56, padding: 5},
  telemetryLabel: {color: colors.textSecondary, fontSize: 10, marginTop: 3},
  telemetryValue: {color: colors.text, fontSize: 11, fontWeight: '800', marginTop: 2},
  notice: {alignItems: 'flex-start', backgroundColor: colors.warningSoft, borderRadius: 14, flexDirection: 'row', marginTop: 8, padding: 9},
  noticeText: {color: colors.textSecondary, flex: 1, fontSize: 12, lineHeight: 18, marginLeft: 9},
  backupButtonWrap: {marginTop: 8},
  backupButton: {alignItems: 'center', borderRadius: 15, flexDirection: 'row', minHeight: 52, paddingHorizontal: 15},
  backupShield: {alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.12)', borderRadius: 11, height: 34, justifyContent: 'center', width: 34},
  backupCopy: {flex: 1, marginLeft: 12},
  backupTitle: {color: colors.text, fontSize: 14, fontWeight: '900'},
  backupSubtitle: {color: 'rgba(255,255,255,0.82)', fontSize: 11, marginTop: 2},
  snapshotsCard: {backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 18, borderWidth: 1, padding: 12},
  snapshotsHeader: {alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between'},
  snapshotsTitle: {color: colors.primaryBright, fontSize: 16, fontWeight: '900'},
  link: {color: colors.primaryBright, fontSize: 13, fontWeight: '900'},
  emptySnapshotsRow: {alignItems: 'center', flexDirection: 'row', justifyContent: 'center', minHeight: 70},
  emptyIcon: {alignItems: 'center', backgroundColor: colors.primaryMuted, borderRadius: 22, height: 44, justifyContent: 'center', width: 44},
  emptyCopy: {flex: 1, marginLeft: 12},
  emptyTitle: {color: colors.text, fontSize: 14, fontWeight: '900'},
  emptyText: {color: colors.textSecondary, fontSize: 12, marginTop: 3},
  snapshotRow: {alignItems: 'center', backgroundColor: colors.surfaceElevated, borderColor: colors.border, borderRadius: 15, borderWidth: 1, flexDirection: 'row', marginTop: 12, minHeight: 82, padding: 12},
  snapshotIcon: {alignItems: 'center', backgroundColor: colors.primaryMuted, borderRadius: 11, height: 34, justifyContent: 'center', width: 34},
  snapshotCopy: {flex: 1, marginLeft: 12},
  snapshotName: {color: colors.text, fontSize: 14, fontWeight: '900'},
  snapshotMeta: {color: colors.textSecondary, fontSize: 11, marginTop: 5},
  snapshotStatus: {color: colors.success, fontSize: 10, fontWeight: '900'},
  statusMessage: {alignItems: 'center', backgroundColor: colors.primaryMuted, borderRadius: 14, flexDirection: 'row', padding: 13},
  warningMessage: {backgroundColor: colors.warningSoft},
  statusMessageText: {color: colors.textSecondary, flex: 1, fontSize: 12, fontWeight: '700', lineHeight: 18, marginLeft: 9},
  nav: {backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 16, borderWidth: 1, bottom: 6, flexDirection: 'row', left: 12, padding: 4, position: 'absolute', right: 12},
  navItem: {alignItems: 'center', borderRadius: 14, flex: 1, justifyContent: 'center', minHeight: 50},
  navItemActive: {backgroundColor: colors.primaryMuted},
  navLabel: {color: colors.textMuted, fontSize: 9, fontWeight: '700', marginTop: 2},
  navLabelActive: {color: colors.primaryBright},
  loading: {alignItems: 'center', backgroundColor: 'rgba(1,7,18,0.62)', bottom: 0, justifyContent: 'center', left: 0, position: 'absolute', right: 0, top: 0},
});
