import DevicePhotosModal from './DevicePhotosModal';
import {DeviceImage} from '../../components/DeviceImage';
import React, {useCallback, useEffect, useState} from 'react';
import {ActivityIndicator, Pressable, StyleSheet, Text, View} from 'react-native';
import {
  getDevices,
  issueDeviceCommand,
  locateDevice,
  reportDeviceSecurityEvent,
  storePhoneData,
  type RegisteredDevice,
} from './device.service';
import {
  getMobileDeviceActions,
  normalizeMobilePlan,
  type MobileDeviceActions,
  type MobilePlan,
} from './device-actions';
import {
  activateFormatProtection,
  getFormatProtectionStatus,
} from './formatProtection.service';
import {enrollmentService} from '../../services/enrollment.service';
import {recoveryOperations} from '../../services/recoveryOperations.service';
import {submitCapabilityReport} from '../../services/deviceCapability.service';
import {
  getOwnershipDocuments,
  type OwnershipDocumentRecord,
} from './ownershipDocument.service';
import {resolveCurrentDeviceId} from '../../services/currentDeviceIdentity';
import {useI18n} from '../../i18n/I18nProvider';

type Props = {
  onDeviceAction?: (message: string) => void;
  onRegister?: () => void;
  planName?: string;
  token?: string;
};

const COMMAND_BY_ACTION: Record<string, string> = {
  Backup: 'BACKUP_DEVICE',
  Lock: 'REMOTE_LOCK',
  'Lost Mode': 'LOST_MODE',
  Notify: 'NOTIFY_CONTACTS',
  'Play Alarm': 'PLAY_ALARM',
};

export default function DeviceListScreen({
  onDeviceAction,
  onRegister,
  planName,
  token,
}: Props): React.JSX.Element {
  const {t} = useI18n();
  const [devices, setDevices] = useState<RegisteredDevice[]>([]);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [busyAction, setBusyAction] = useState('');

  const loadDevices = useCallback(async () => {
    if (!token) {
      setDevices([]);
      return;
    }

    setIsLoading(true);
    setError('');
    try {
      setDevices(await getDevices(token));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : t('m.deviceListScreen.unableToLoadDevices'));
    } finally {
      setIsLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadDevices();
  }, [loadDevices]);

  const [currentMobileDeviceId, setCurrentMobileDeviceId] = useState('');
  useEffect(() => { let active = true; void resolveCurrentDeviceId().then(id => { if (active) setCurrentMobileDeviceId(id || ''); }).catch(() => undefined); return () => { active = false; }; }, [token]);
  const plan = normalizeMobilePlan(planName);

  async function runDeviceAction(action: string, device: RegisteredDevice) {
    const name = device.name || device.deviceName || 'Registered Device';
    const busyKey = `${device.id}:${action}`;

    setError('');
    setBusyAction(busyKey);
    try {
      if (action === 'Locate') {
        await locateDevice(token || '', device.id, currentMobileDeviceId);
        onDeviceAction?.(`Locate command queued for ${name}`);
        return;
      }

      if (action === 'Protection') {
        const status = await getFormatProtectionStatus(device.id, token || '');
        if (status.status === 'active' && status.serverVerified) {
          onDeviceAction?.(`Format/wipe protection is active and verified for ${name}`);
          return;
        }
        const result = await activateFormatProtection(device.id, token || '');
        onDeviceAction?.(
          result.status === 'enrollment_required'
            ? `${name} requires managed-device enrollment before format protection can activate`
            : `Format/wipe protection policy queued for ${name}; activation awaits device verification`,
        );
        return;
      }

      if (action === 'Enrollment') {
        const platform = String(device.osFamily || '').toLowerCase();
        await (platform.includes('ios')
          ? enrollmentService.createApple(token || '', device.id)
          : enrollmentService.createAndroid(token || '', device.id));
        onDeviceAction?.(`Managed enrollment requested for ${name}`);
        return;
      }

      if (action === 'Capabilities') {
        const report = await submitCapabilityReport(token || '', {
          deviceId: device.id,
          pushReady: false,
          canLocateInBackground: false,
        });
        onDeviceAction?.(`${name} capability state: ${report.complianceState}`);
        return;
      }

      if (action === 'Recovery Case') {
        const recovery = await recoveryOperations.createCase(token || '', device.id);
        onDeviceAction?.(`Recovery case ${recovery.caseNumber} opened for ${name}`);
        return;
      }

      const command = COMMAND_BY_ACTION[action];
      if (command) {
        await issueDeviceCommand(token || '', device.id, command, currentMobileDeviceId);
        onDeviceAction?.(`${action} command queued for ${name}`);
        return;
      }

      if (action === 'Store Data') {
        await storePhoneData(token || '', device.id, currentMobileDeviceId);
        onDeviceAction?.(`Phone data stored for ${name}`);
        return;
      }

      if (action === 'SIM Alerts') {
        onDeviceAction?.('SIM alerts require an observed device event; opening this view does not create one.');
        return;
      }

      onDeviceAction?.(`${action} opened for ${name}`);
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : `Unable to run ${action}.`);
    } finally {
      setBusyAction('');
    }
  }

  if (isLoading && devices.length === 0) {
    return <ActivityIndicator color="#2563ff" />;
  }

  return (
    <View style={styles.stack}>
      <View style={styles.headerRow}>
        <Text style={styles.count}>{devices.length} device{devices.length === 1 ? '' : 's'}</Text>
        <Pressable
          accessibilityRole="button"
          onPress={loadDevices}
          style={({pressed}) => [styles.refresh, pressed && styles.pressed]}>
          <Text style={styles.refreshText}>{t('web.advanced.refresh')}</Text>
        </Pressable>
      </View>

      {error ? <Text style={styles.error}>{error}</Text> : null}

      {devices.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>{t('m.deviceListScreen.noDevicesRegisteredYet')}</Text>
          <Text style={styles.emptyText}>{t('m.deviceListScreen.registerThisPhoneOrAdd')}</Text>
          {onRegister ? (
            <Pressable
              accessibilityRole="button"
              onPress={onRegister}
              style={({pressed}) => [styles.primaryButton, pressed && styles.pressed]}>
              <Text style={styles.primaryButtonText}>{t('nav.registerDevice')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : (
        devices.map(device => (
          <DeviceCard
            busyAction={busyAction}
            currentDeviceId={currentMobileDeviceId}
            device={device}
            key={device.id}
            onAction={action => runDeviceAction(action, device)}
            plan={plan}
            token={token}
          />
        ))
      )}

      {onRegister && devices.length > 0 ? (
        <Pressable
          accessibilityLabel={t('nav.registerDevice')}
          accessibilityRole="button"
          onPress={onRegister}
          style={({pressed}) => [styles.fab, pressed && styles.pressed]}>
          <Text style={styles.fabText}>+</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function DeviceCard({
  busyAction,
  currentDeviceId,
  device,
  onAction,
  plan,
  token,
}: {
  busyAction: string;
  currentDeviceId: string;
  device: RegisteredDevice;
  onAction: (action: string) => void;
  plan: MobilePlan;
  token?: string;
}) {
  const {t} = useI18n();
  const [ownershipDocuments, setOwnershipDocuments] = useState<OwnershipDocumentRecord[]>([]);
  const [ownershipError, setOwnershipError] = useState('');
  const [ownershipOpen, setOwnershipOpen] = useState(false);
  const [ownershipLoading, setOwnershipLoading] = useState(false);
  const [photosOpen, setPhotosOpen] = useState(false); // R8.4 owner photos
  const isComputer = /computer|desktop|laptop/i.test(
    [device.type, device.deviceType, device.osFamily].filter(Boolean).join(' '),
  );
  const actions = getMobileDeviceActions({
    currentDeviceId,
    targetDeviceId: device.id,
    plan,
  });
  const isSameDevice = Boolean(actions.disabledReason);
  const planReason = plan === 'trial' ? t('m.deviceListScreen.upgradeRequiredForLockLost') : null;

  async function toggleOwnership() {
    if (ownershipOpen) {
      setOwnershipOpen(false);
      return;
    }
    setOwnershipOpen(true);
    if (!token || ownershipDocuments.length > 0) return;
    setOwnershipLoading(true);
    setOwnershipError('');
    try {
      setOwnershipDocuments(await getOwnershipDocuments(token, device.id));
    } catch (loadError) {
      setOwnershipError(loadError instanceof Error ? loadError.message : t('web.ownershipParityPanel.unableToLoadOwnershipRecords'));
    } finally {
      setOwnershipLoading(false);
    }
  }

  return (
    <View style={styles.deviceCard}>
      <DevicePhotosModal visible={photosOpen} deviceId={String(device.id)} deviceName={device.name || device.deviceName || 'Device'} token={token} onClose={() => setPhotosOpen(false)} />
      <View style={styles.deviceMain}>
        <View style={styles.deviceIcon}>
          <DeviceImage deviceId={String(device.id)} size={52} computer={isComputer} />
        </View>
        <View style={styles.deviceText}>
          <View style={styles.deviceTitleRow}>
            <Text style={styles.name}>{device.name || device.deviceName || t('web.backendControls.registeredDevice')}</Text>
            <Text style={styles.onlinePill}>{device.status || t('web.dashboard.online')}</Text>
          </View>
          <Text style={styles.meta}>{[device.brand, device.model].filter(Boolean).join(' ') || t('web.deviceCard.unknownModel')}</Text>
          <Text style={styles.meta}>{[device.osFamily, device.osVersion].filter(Boolean).join(' ') || t('m.deviceListScreen.osPending')}</Text>
          <Text style={styles.trust}>{isSameDevice ? t('m.dashboardScreen.thisDevice') : t('m.deviceListScreen.lastSeenNow')}</Text>
        </View>
      </View>

      {isSameDevice ? (
        <View style={styles.sameDevicePanel}>
          <Text style={styles.sameDeviceTitle}>{t('m.deviceListScreen.sameDeviceMonitoringActive')}</Text>
          <Text style={styles.sameDeviceText}>
            {t('m.deviceListScreen.mapLastLocationBackupStatus')}
          </Text>
        </View>
      ) : null}

      <View style={styles.actionRow}>
        <MiniButton
          isBusy={ownershipLoading}
          label={t('m.deviceCard.ownership')}
          onPress={() => void toggleOwnership()}
        />
        <MiniButton label="Photos" onPress={() => setPhotosOpen(true)} />
        <MiniButton
          disabled={!actions.canViewMap}
          isBusy={busyAction === `${device.id}:Map`}
          label={t('m.deviceCard.map')}
          onPress={() => onAction('Map')}
        />
        <MiniButton
          disabled={!actions.canLocate}
          isBusy={busyAction === `${device.id}:Locate`}
          label={t('web.deviceListPanel.locate')}
          onPress={() => onAction('Locate')}
        />
        {isComputer ? (
          <>
            <MiniButton
              disabled={!actions.canBackup}
              isBusy={busyAction === `${device.id}:Backup`}
              label={t('web.backendControls.backup')}
              onPress={() => onAction('Backup')}
            />
            <MiniButton
              isBusy={busyAction === `${device.id}:Report`}
              label={t('m.deviceListScreen.report')}
              onPress={() => onAction('Report')}
            />
          </>
        ) : (
          <>
            {isSameDevice ? (
              <>
                <MiniButton
                  disabled={!actions.canStorePhoneData}
                  isBusy={busyAction === `${device.id}:Store Data`}
                  label={t('m.deviceListScreen.storeData')}
                  onPress={() => onAction('Store Data')}
                />
                <MiniButton
                  disabled={!actions.canReceiveSimChangeAlerts}
                  isBusy={busyAction === `${device.id}:SIM Alerts`}
                  label={t('m.deviceListScreen.simAlerts')}
                  onPress={() => onAction('SIM Alerts')}
                />
              </>
            ) : null}
            <MiniButton
              disabled={!actions.canLock}
              isBusy={busyAction === `${device.id}:Lock`}
              label={t('web.advanced.lock')}
              onPress={() => onAction('Lock')}
            />
            <MiniButton
              disabled={!actions.canLostMode}
              isBusy={busyAction === `${device.id}:Lost Mode`}
              label={t('web.deviceListPanel.lostMode')}
              onPress={() => onAction('Lost Mode')}
            />
            <MiniButton
              disabled={!actions.canPlayAlarm}
              isBusy={busyAction === `${device.id}:Play Alarm`}
              label={t('m.deviceCard.playAlarm')}
              onPress={() => onAction('Play Alarm')}
            />
            <MiniButton
              isBusy={busyAction === `${device.id}:Protection`}
              label={t('web.dashboard.protection')}
              onPress={() => onAction('Protection')}
            />
            <MiniButton
              isBusy={busyAction === `${device.id}:Enrollment`}
              label={t('m.deviceCard.enrollment')}
              onPress={() => onAction('Enrollment')}
            />
            {isSameDevice ? (
              <MiniButton
                isBusy={busyAction === `${device.id}:Capabilities`}
                label={t('m.deviceListScreen.capabilities')}
                onPress={() => onAction('Capabilities')}
              />
            ) : null}
            {!isSameDevice ? (
              <>
                <MiniButton
                  disabled={!actions.canBackup}
                  isBusy={busyAction === `${device.id}:Backup`}
                  label={t('web.backendControls.backup')}
                  onPress={() => onAction('Backup')}
                />
                <MiniButton
                  disabled={!actions.canNotifyContacts}
                  isBusy={busyAction === `${device.id}:Notify`}
                  label={t('m.deviceCard.notify')}
                  onPress={() => onAction('Notify')}
                />
                <MiniButton
                  disabled={!actions.canGenerateRecoveryCase}
                  isBusy={busyAction === `${device.id}:Recovery Case`}
                  label={t('m.deviceCard.case')}
                  onPress={() => onAction('Recovery Case')}
                />
              </>
            ) : null}
          </>
        )}
      </View>
      {ownershipOpen ? (
        <View style={styles.ownershipPanel}>
          <Text style={styles.ownershipTitle}>{t('web.ownershipParityPanel.ownershipRecords')}</Text>
          {ownershipError ? <Text style={styles.error}>{ownershipError}</Text> : null}
          {!ownershipLoading && !ownershipError && ownershipDocuments.length === 0 ? (
            <Text style={styles.ownershipEmpty}>{t('m.deviceListScreen.noOwnershipDocumentsAttached')}</Text>
          ) : null}
          {ownershipDocuments.map(document => (
            <View key={document.id} style={styles.ownershipRow}>
              <View style={styles.ownershipCopy}>
                <Text style={styles.ownershipType}>{document.documentType.replace(/_/g, ' ')}</Text>
                <Text numberOfLines={1} style={styles.ownershipFile}>{document.fileName}</Text>
                <Text style={styles.ownershipDate}>{new Date(document.createdAt).toLocaleDateString()}</Text>
              </View>
              <View style={styles.ownershipState}>
                <Text style={styles.ownershipStatus}>{document.verificationStatus.replace(/_/g, ' ')}</Text>
                <Text style={styles.ownershipDetail}>{t('m.deviceListScreen.ocr')} {document.extractionStatus.replace(/_/g, ' ')}</Text>
                <Text style={styles.ownershipDetail}>{document.userConfirmed ? t('m.deviceListScreen.fieldsConfirmed') : t('m.deviceListScreen.fieldsNotConfirmed')}</Text>
                <Text style={styles.ownershipScore}>{t('m.deviceListScreen.score')} {document.ownershipScore}</Text>
              </View>
            </View>
          ))}
        </View>
      ) : null}
      {actions.disabledReason ? (
        <Text style={styles.disabledReason}>{actions.disabledReason}</Text>
      ) : planReason ? (
        <Text style={styles.disabledReason}>{planReason}</Text>
      ) : null}
    </View>
  );
}

function MiniButton({
  disabled = false,
  isBusy = false,
  label,
  onPress,
}: {
  disabled?: boolean;
  isBusy?: boolean;
  label: string;
  onPress: () => void;
}) {
  const {t} = useI18n();
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled || isBusy}
      onPress={onPress}
      style={({pressed}) => [
        styles.miniButton,
        (disabled || isBusy) && styles.miniButtonDisabled,
        pressed && styles.pressed,
      ]}>
      <Text style={[styles.miniButtonText, (disabled || isBusy) && styles.miniButtonTextDisabled]}>
        {isBusy ? t('m.deviceListScreen.working') : label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  stack: {
    gap: 12,
  },
  headerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  count: {
    color: '#42577a',
    fontSize: 14,
    fontWeight: '800',
  },
  refresh: {
    borderColor: '#c9d8f0',
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  refreshText: {
    color: '#0f56ff',
    fontWeight: '800',
  },
  error: {
    color: '#b42318',
    fontSize: 13,
    fontWeight: '700',
  },
  emptyCard: {
    backgroundColor: '#f8fbff',
    borderColor: '#d2def1',
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
  },
  emptyTitle: {
    color: '#061b46',
    fontSize: 17,
    fontWeight: '900',
  },
  emptyText: {
    color: '#64748b',
    fontSize: 14,
    lineHeight: 20,
    marginTop: 6,
  },
  primaryButton: {
    alignItems: 'center',
    backgroundColor: '#2563ff',
    borderRadius: 12,
    justifyContent: 'center',
    marginTop: 14,
    minHeight: 48,
    paddingHorizontal: 12,
  },
  primaryButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '900',
  },
  deviceCard: {
    borderColor: '#d2def1',
    borderRadius: 18,
    borderWidth: 1,
    gap: 12,
    padding: 14,
  },
  deviceMain: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 14,
  },
  deviceIcon: {
    alignItems: 'center',
    backgroundColor: '#e8f0ff',
    borderRadius: 14,
    height: 58,
    justifyContent: 'center',
    width: 58,
  },
  deviceIconScreen: {
    borderColor: '#2563ff',
    borderRadius: 8,
    borderWidth: 4,
    height: 36,
    width: 24,
  },
  computerIcon: {
    borderRadius: 6,
    height: 30,
    width: 38,
  },
  deviceText: {
    flex: 1,
  },
  deviceTitleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'space-between',
  },
  name: {
    color: '#061b46',
    flex: 1,
    fontSize: 18,
    fontWeight: '900',
  },
  onlinePill: {
    backgroundColor: '#dcfce7',
    borderRadius: 999,
    color: '#15803d',
    fontSize: 10,
    fontWeight: '900',
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingVertical: 4,
    textTransform: 'uppercase',
  },
  meta: {
    color: '#64748b',
    fontSize: 13,
    marginTop: 4,
  },
  trust: {
    color: '#0c7a3b',
    fontSize: 12,
    fontWeight: '900',
    marginTop: 7,
    textTransform: 'uppercase',
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  miniButton: {
    alignItems: 'center',
    backgroundColor: '#ffffff',
    borderColor: '#c9d8f0',
    borderRadius: 12,
    borderWidth: 1,
    flexBasis: '31%',
    flexGrow: 1,
    justifyContent: 'center',
    minHeight: 42,
    paddingHorizontal: 8,
  },
  miniButtonText: {
    color: '#0f56ff',
    fontSize: 12,
    fontWeight: '900',
  },
  miniButtonDisabled: {
    backgroundColor: '#f1f5f9',
    borderColor: '#d7e0ee',
  },
  miniButtonTextDisabled: {
    color: '#94a3b8',
  },
  sameDevicePanel: {
    backgroundColor: '#effdf5',
    borderColor: '#bbf7d0',
    borderRadius: 12,
    borderWidth: 1,
    padding: 10,
  },
  sameDeviceTitle: {
    color: '#047857',
    fontSize: 13,
    fontWeight: '900',
  },
  sameDeviceText: {
    color: '#31516d',
    fontSize: 12,
    lineHeight: 17,
    marginTop: 3,
  },
  disabledReason: {
    color: '#64748b',
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 17,
  },
  ownershipPanel: {
    backgroundColor: '#f8fbff',
    borderColor: '#d2def1',
    borderRadius: 8,
    borderWidth: 1,
    gap: 9,
    padding: 12,
  },
  ownershipTitle: {
    color: '#102b55',
    fontSize: 14,
    fontWeight: '900',
  },
  ownershipEmpty: {
    color: '#64748b',
    fontSize: 12,
  },
  ownershipRow: {
    alignItems: 'center',
    borderTopColor: '#dce5f2',
    borderTopWidth: 1,
    flexDirection: 'row',
    paddingTop: 9,
  },
  ownershipCopy: {flex: 1},
  ownershipType: {color: '#243b62', fontSize: 12, fontWeight: '900'},
  ownershipFile: {color: '#64748b', fontSize: 11, marginTop: 2},
  ownershipDate: {color: '#7b8da7', fontSize: 10, marginTop: 3},
  ownershipState: {alignItems: 'flex-end', marginLeft: 10},
  ownershipStatus: {color: '#8a5400', fontSize: 10, fontWeight: '900'},
  ownershipDetail: {color: '#64748b', fontSize: 9, marginTop: 2},
  ownershipScore: {color: '#526887', fontSize: 10, marginTop: 3},
  fab: {
    alignItems: 'center',
    alignSelf: 'flex-end',
    backgroundColor: '#2563ff',
    borderRadius: 28,
    elevation: 4,
    height: 56,
    justifyContent: 'center',
    marginTop: 4,
    shadowColor: '#0f2a5f',
    shadowOffset: {height: 4, width: 0},
    shadowOpacity: 0.18,
    shadowRadius: 8,
    width: 56,
  },
  fabText: {
    color: '#ffffff',
    fontSize: 30,
    fontWeight: '700',
    marginTop: -2,
  },
  pressed: {
    opacity: 0.72,
  },
});
