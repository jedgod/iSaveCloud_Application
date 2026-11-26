import React, {useCallback, useEffect, useState} from 'react';
import {ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View} from 'react-native';
import {Ionicons} from '@expo/vector-icons';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {
  formatWhen, humanizeAction, loadDeviceActivity, loadDeviceDetails, renameDevice, updateDeviceSettings,
  type DeviceAuditEntry, type DeviceDetails, type SafeSettings,
} from '../../services/deviceDetails.service';

type Tab = 'OVERVIEW' | 'ACTIVITY' | 'COMMANDS' | 'SETTINGS';
const TABS: Array<{id: Tab; label: string}> = [
  {id: 'OVERVIEW', label: 'Overview'},
  {id: 'ACTIVITY', label: 'Activity'},
  {id: 'COMMANDS', label: 'Commands'},
  {id: 'SETTINGS', label: 'Settings'},
];

type Props = {visible: boolean; deviceId: string; deviceName: string; onClose: () => void; onChanged?: () => void};

/** Device details, rename, activity log, command history and safe settings: the phone's version of the web "More" menu panels. */
export default function DeviceDetailsModal({visible, deviceId, deviceName, onClose, onChanged}: Props) {
  const insets = useSafeAreaInsets(); // the sheet is drawn under the system navigation bar: keep its content clear of it
  const [tab, setTab] = useState<Tab>('OVERVIEW');
  const [details, setDetails] = useState<DeviceDetails | null>(null);
  const [activity, setActivity] = useState<DeviceAuditEntry[] | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');

  const loadDetails = useCallback(async () => {
    setLoading(true); setMessage('');
    try {
      const next = await loadDeviceDetails(deviceId);
      setDetails(next); setName(next.name);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'The details could not be loaded.'); }
    finally { setLoading(false); }
  }, [deviceId]);

  useEffect(() => {
    if (visible) { setTab('OVERVIEW'); void loadDetails(); }
    else { setDetails(null); setActivity(null); setMessage(''); } // nothing outlives the screen
  }, [visible, loadDetails]);

  useEffect(() => {
    if (!visible || tab !== 'ACTIVITY' || activity) return;
    setLoading(true);
    loadDeviceActivity(deviceId).then(setActivity).catch(error => setMessage(error instanceof Error ? error.message : 'The activity could not be loaded.')).finally(() => setLoading(false));
  }, [visible, tab, activity, deviceId]);

  async function rename() {
    const next = name.trim();
    if (!next || next === details?.name) return;
    setBusy(true); setMessage('');
    try { setDetails(await renameDevice(deviceId, next)); setActivity(null); setMessage('Renamed.'); onChanged?.(); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'The device could not be renamed.'); }
    finally { setBusy(false); }
  }

  async function toggle(settings: SafeSettings) {
    setBusy(true); setMessage('');
    try { setDetails(await updateDeviceSettings(deviceId, settings)); setActivity(null); onChanged?.(); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'The setting could not be changed.'); }
    finally { setBusy(false); }
  }

  const rows: Array<[string, string | undefined]> = details ? [
    ['Status', details.status], ['Trust', details.trustStatus], ['Brand', details.brand], ['Model', details.model || details.modelNumber],
    ['System', [details.osFamily, details.osVersion].filter(Boolean).join(' ')], ['Storage', details.storageCapacity],
    ['Serial', details.serialNumber], ['IMEI', details.imei], ['Secure ID', details.secureDeviceId],
    ['Registered', formatWhen(details.createdAt)], ['Last sync', formatWhen(details.lastSyncAt)], ['Registered via', details.registrationSource],
  ] : [];

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, {paddingBottom: Math.max(insets.bottom, 0) + 56}]}>
          <View style={styles.header}>
            <Text style={styles.title} numberOfLines={1}>{details?.name || deviceName}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose}><Ionicons name="close" size={22} color="#fff" /></Pressable>
          </View>
          <View style={styles.tabs}>
            {TABS.map(item => (
              <Pressable key={item.id} accessibilityRole="tab" accessibilityState={{selected: tab === item.id}} onPress={() => setTab(item.id)} style={[styles.tab, tab === item.id && styles.tabOn]}>
                <Text style={[styles.tabText, tab === item.id && styles.tabTextOn]}>{item.label}</Text>
              </Pressable>
            ))}
          </View>
          <ScrollView contentContainerStyle={styles.body}>
            {loading ? <ActivityIndicator color="#5ea0ff" /> : null}
            {message ? <Text style={styles.message}>{message}</Text> : null}

            {tab === 'OVERVIEW' && details ? (
              <>
                {rows.filter(([, value]) => value).map(([label, value]) => (
                  <View key={label} style={styles.row}><Text style={styles.key}>{label}</Text><Text style={styles.value} numberOfLines={1}>{value}</Text></View>
                ))}
                <Text style={styles.label}>Rename this device</Text>
                <View style={styles.renameRow}>
                  <TextInput value={name} onChangeText={setName} maxLength={80} style={[styles.input, styles.flex]} placeholderTextColor="#7f91ab" placeholder="Device name" />
                  <Pressable accessibilityRole="button" disabled={busy || !name.trim() || name.trim() === details.name} onPress={() => void rename()} style={[styles.primary, (busy || !name.trim() || name.trim() === details.name) && styles.disabled]}>
                    <Text style={styles.primaryText}>Save</Text>
                  </Pressable>
                </View>
              </>
            ) : null}

            {tab === 'ACTIVITY' ? (
              activity && activity.length ? activity.map(entry => (
                <View key={entry.id} style={styles.row}><Text style={styles.valueLeft} numberOfLines={1}>{humanizeAction(entry.action)}</Text><Text style={styles.key}>{formatWhen(entry.createdAt)}</Text></View>
              )) : (!loading ? <Text style={styles.hint}>No activity recorded for this device.</Text> : null)
            ) : null}

            {tab === 'COMMANDS' ? (
              details?.commands?.length ? details.commands.map(command => (
                <View key={command.id} style={styles.card}>
                  <View style={styles.row}><Text style={styles.valueLeft}>{humanizeAction(command.command)}</Text><Text style={[styles.badge, command.status === 'FAILED' && styles.badgeBad]}>{humanizeAction(command.status)}</Text></View>
                  <Text style={styles.key}>{formatWhen(command.issuedAt)}</Text>
                  {command.failureReason ? <Text style={styles.hint}>{command.failureReason}</Text> : null}
                </View>
              )) : (!loading ? <Text style={styles.hint}>No commands have been sent to this device.</Text> : null)
            ) : null}

            {tab === 'SETTINGS' && details ? (
              <>
                <View style={styles.row}>
                  <View style={styles.flex}><Text style={styles.valueLeft}>Remote lock</Text><Text style={styles.hint}>Allow this device to be locked remotely.</Text></View>
                  <Switch value={details.remoteLockEnabled === true} disabled={busy} onValueChange={value => void toggle({remoteLockEnabled: value})} />
                </View>
                <View style={styles.row}>
                  <View style={styles.flex}><Text style={styles.valueLeft}>Monitoring</Text><Text style={styles.hint}>Let iSaveCloud track this device's health and status.</Text></View>
                  <Switch value={details.monitoringEnabled === true} disabled={busy} onValueChange={value => void toggle({monitoringEnabled: value})} />
                </View>
                <Text style={styles.hint}>Wipe and factory-reset protection need a managed-device policy and can't be changed from the phone.</Text>
              </>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {flex: 1, backgroundColor: 'rgba(3,10,22,0.7)', justifyContent: 'flex-end'},
  sheet: {backgroundColor: '#0b1a2d', borderTopLeftRadius: 16, borderTopRightRadius: 16, maxHeight: '88%', minHeight: '50%'},
  header: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 10, borderBottomColor: '#1b3350', borderBottomWidth: 1},
  title: {color: '#fff', fontSize: 15, fontWeight: '800', flex: 1, marginRight: 10},
  tabs: {flexDirection: 'row', gap: 6, paddingHorizontal: 12, paddingVertical: 8},
  tab: {flex: 1, alignItems: 'center', paddingVertical: 7, borderRadius: 10, borderWidth: 1, borderColor: '#1b3350'},
  tabOn: {backgroundColor: '#17376e', borderColor: '#3b7cff'},
  tabText: {color: '#9db0c8', fontSize: 12, fontWeight: '700'},
  tabTextOn: {color: '#fff'},
  body: {paddingHorizontal: 14, paddingBottom: 14, gap: 8},
  row: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingVertical: 6, borderBottomColor: '#14283f', borderBottomWidth: 1},
  key: {color: '#9db0c8', fontSize: 12},
  value: {color: '#fff', fontSize: 13, fontWeight: '600', flexShrink: 1, textAlign: 'right'},
  valueLeft: {color: '#fff', fontSize: 13, fontWeight: '600', flexShrink: 1},
  label: {color: '#c7d4e6', fontSize: 12, marginTop: 8},
  hint: {color: '#9db0c8', fontSize: 12, lineHeight: 17},
  message: {color: '#ffd9a0', fontSize: 12},
  card: {borderWidth: 1, borderColor: '#1b3350', borderRadius: 10, padding: 10, gap: 4, backgroundColor: '#0e2138'},
  badge: {color: '#9ed0ff', fontSize: 11, fontWeight: '700'},
  badgeBad: {color: '#ffb4b4'},
  renameRow: {flexDirection: 'row', gap: 8, alignItems: 'center'},
  input: {borderWidth: 1, borderColor: '#27476b', borderRadius: 10, color: '#fff', paddingHorizontal: 10, paddingVertical: 8, fontSize: 14},
  flex: {flex: 1},
  primary: {backgroundColor: '#2563eb', borderRadius: 10, paddingVertical: 10, paddingHorizontal: 16, alignItems: 'center'},
  primaryText: {color: '#fff', fontWeight: '800'},
  disabled: {opacity: 0.45},
});
