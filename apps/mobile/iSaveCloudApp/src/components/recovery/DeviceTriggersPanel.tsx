import React, {useCallback, useEffect, useRef, useState} from 'react';
import {ActivityIndicator, Alert, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import {Ionicons} from '@expo/vector-icons';
import {listDevices} from '../../services/devices.service';
import type {MobileDevice} from '../../types/devices.types';
import {useStepUp} from '../../features/auth/useStepUp';
import {StepUpPasswordModal} from '../../features/auth/components/StepUpPasswordModal';
import {
  archiveToActivityLog, clearAtMs, explainRow, explainTriggerError, loadTriggerHistory, makeRow, runTrigger, SHEET_TRIGGERS, shortReason, TRIGGERS, type CaseInput, type DeviceFix, type TriggerDef, type TriggerId, type TriggerRow,
} from '../../features/recovery/deviceTriggers.service';
import {dismissLocal, loadLocalState, markArchived, recordLocalHistory} from '../../features/recovery/triggerHistory.service';
import DeviceTransferModal from '../../features/devices/DeviceTransferModal';
import DeviceDetailsModal from '../../features/devices/DeviceDetailsModal';
import DevicePhotosModal from '../../features/devices/DevicePhotosModal';
import DeviceOwnershipModal from '../../features/devices/DeviceOwnershipModal';
import {LocationMap} from './LocationMap';

/** A request from outside (the Dashboard shortcuts) to start one trigger straight away. `nonce` makes the same request usable twice in a row. */
export type TriggerIntent = {id: 'LOST_MODE' | 'CASE'; nonce: number};

type Props = {
  accessToken?: string | null;
  activeCaseId?: string | null;
  activeCaseDeviceId?: string | null;
  onProtection: () => void;
  onChanged?: () => void;
  intent?: TriggerIntent | null;
  onIntentHandled?: () => void;
};

const NO_ROUTE: Array<{latitude: number; longitude: number}> = []; // a constant, so the map is not told to update every second

const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

const timeAgo = (iso: string) => {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (!Number.isFinite(seconds)) return '';
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`;
  return `${Math.floor(seconds / 86400)} d ago`;
};

const mmddyyyy = (iso: string) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const two = (value: number) => String(value).padStart(2, '0');
  return `${two(date.getMonth() + 1)}/${two(date.getDate())}/${date.getFullYear()}`;
};

/** The position a Locate found: map, coordinates, how it was obtained and how old it is. Lives inside the row's "+", above the description. */
function FixBlock({fix, name}: {fix: DeviceFix; name: string}) {
  return (
    <View style={styles.fixCard}>
      <View style={styles.fixHead}>
        <Text style={styles.fixTitle}>Location · {name}</Text>
        <Text style={styles.fixAge}>{fix.source === 'THIS_PHONE' ? 'GPS · ' : 'Last reported · '}{timeAgo(fix.at)}</Text>
      </View>
      <View style={styles.fixMap}>
        <LocationMap point={{latitude: fix.latitude, longitude: fix.longitude, accuracy: fix.accuracy}} route={NO_ROUTE} recenterToken={0} pin />
      </View>
      <View style={styles.fixFoot}>
        <Text style={styles.fixCoords}>{fix.latitude.toFixed(5)}, {fix.longitude.toFixed(5)}{fix.accuracy != null ? `  ±${Math.round(fix.accuracy)} m` : ''}</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            const label = encodeURIComponent(name || 'Device');
            void Linking.openURL(Platform.OS === 'ios' ? `http://maps.apple.com/?ll=${fix.latitude},${fix.longitude}&q=${label}` : `geo:${fix.latitude},${fix.longitude}?q=${fix.latitude},${fix.longitude}(${label})`).catch(() => undefined);
          }}
          style={styles.fixButton}>
          <Ionicons name="navigate" size={14} color="#fff" />
          <Text style={styles.fixButtonText}>Open in Maps</Text>
        </Pressable>
      </View>
    </View>
  );
}

/**
 * "Device Triggers": pick a device and an action, Save performs it, and the table below shows what has been issued. Commands are queued by the server (so "In-Queue"
 * until the device acts on them); the rows for notices, cases, protection and enrollment are kept for this visit only.
 */
export function DeviceTriggersPanel({accessToken, activeCaseId, activeCaseDeviceId, onProtection, onChanged, intent, onIntentHandled}: Props) {
  const token = accessToken ?? '';
  const {runWithStepUp, stepUpModalProps} = useStepUp(token);
  const [devices, setDevices] = useState<MobileDevice[]>([]);
  const [device, setDevice] = useState<MobileDevice | null>(null);
  const [trigger, setTrigger] = useState<TriggerDef>(TRIGGERS[0] as TriggerDef);
  const [picker, setPicker] = useState<'device' | 'trigger' | null>(null);
  const [rows, setRows] = useState<TriggerRow[]>([]);
  const [sheet, setSheet] = useState<TriggerId | null>(null);
  const [dismissed, setDismissed] = useState<string[]>([]); // rows hidden by the person (display only)
  const [now, setNow] = useState(() => Date.now());
  const [archived, setArchived] = useState<string[]>([]); // rows already filed in More > Activity Log
  const sending = useRef<Set<string>>(new Set());
  const [openRows, setOpenRows] = useState<Record<string, boolean>>({}); // rows whose "+" explanation is showing
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [caseOpen, setCaseOpen] = useState(false);
  const [caseKind, setCaseKind] = useState<CaseInput['type']>('MISSING');
  const [caseText, setCaseText] = useState('');
  const [autoStart, setAutoStart] = useState<TriggerId | null>(null);

  useEffect(() => {
    if (!token) return;
    listDevices(token).then(result => { setDevices(result.devices); setDevice(current => current ?? result.devices[0] ?? null); }).catch(() => setMessage('Your devices could not be loaded.'));
  }, [token]);

  const refresh = useCallback(async () => {
    if (!device) { setRows([]); return; }
    setLoading(true);
    // The server's command history plus what this phone recorded (refused attempts, notices, cases, enrollment, sheets opened).
    const [server, local] = await Promise.all([loadTriggerHistory(device.id).catch(() => [] as TriggerRow[]), loadLocalState(device.id)]);
    const mine = local.rows;
    setDismissed(local.dismissed);
    setArchived(local.archived);
    setNow(Date.now());
    // A Locate the phone recorded with its map replaces the server's own row for the same press.
    const mineLocate = mine.filter(row => row.type === 'Locate');
    const seen = server.filter(row => !(row.type === 'Locate' && mineLocate.some(m => Math.abs(new Date(m.at).getTime() - new Date(row.at).getTime()) < 120000)));
    setRows([...seen, ...mine]);
    setLoading(false);
  }, [device]);
  useEffect(() => { void refresh(); }, [refresh]);

  const execute = useCallback(async (id: TriggerId, caseInput?: CaseInput) => {
    if (!device || !token) return;
    setBusy(true); setMessage('');
    try {
      const outcome = await runTrigger({token, deviceId: device.id, deviceName: device.displayName, trigger: id, activeCaseId, activeCaseDeviceId, supportsLostMode: device.supportsLostMode, caseInput, runWithStepUp, openProtection: onProtection, isThisPhone: device.isCurrentInstallation});
      setMessage(outcome.message);
      if (outcome.local) {
        await recordLocalHistory(device.id, outcome.local);
        if (outcome.local.fix) { const key = outcome.local.key; setOpenRows(current => ({...current, [key]: true})); } // the new Locate row opens by itself, map first
      }
      await refresh();
      onChanged?.();
    } catch (error) {
      const text = explainTriggerError(error);
      if (text) { // a cancelled password prompt is not an attempt; anything the server or the rules refused is recorded
        setMessage(text);
        await recordLocalHistory(device.id, makeRow(id, 'Failed', shortReason(error)));
        await refresh();
      }
    } finally { setBusy(false); }
  }, [device, token, activeCaseId, runWithStepUp, onProtection, refresh, onChanged]);

  // Lost Mode and Report act on ANOTHER registered device: the server refuses to lock or report the phone in your hand. So when a Dashboard shortcut asks for one of
  // them, pick a different device if there is one (the person can still change it), then start the flow once that choice has settled.
  useEffect(() => {
    if (!intent || !devices.length) return;
    const wanted = TRIGGERS.find(item => item.id === intent.id);
    if (!wanted) { onIntentHandled?.(); return; }
    const caseDevice = intent.id === 'LOST_MODE' && activeCaseDeviceId
      ? devices.find(item => item.id === activeCaseDeviceId)
      : undefined;
    const other = devices.find(item => !item.isCurrentInstallation);
    setDevice(current => caseDevice ?? (current && !current.isCurrentInstallation ? current : other ?? current ?? devices[0] ?? null));
    setTrigger(wanted); setOpen(true); setAutoStart(wanted.id);
    onIntentHandled?.();
  }, [intent, devices, activeCaseDeviceId, onIntentHandled]);

  function save() {
    if (!device) { setMessage('Select a device first.'); return; }
    if (SHEET_TRIGGERS.has(trigger.id)) {
      void recordLocalHistory(device.id, makeRow(trigger.id, 'Initiated')).then(refresh);
      setSheet(trigger.id);
      return;
    }
    if (trigger.id === 'CASE') { setCaseOpen(true); return; }
    if (trigger.confirm) {
      Alert.alert(`${trigger.label} · ${device.displayName}`, trigger.confirm, [{text: 'Cancel', style: 'cancel'}, {text: 'Confirm', onPress: () => void execute(trigger.id)}]);
      return;
    }
    void execute(trigger.id);
  }

  useEffect(() => {
    if (!autoStart || !device || trigger.id !== autoStart) return;
    setAutoStart(null);
    save();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, device, trigger]);

  // What is shown: not dismissed, and not past its clear time. Pending (In-Queue) and refused (Failed) rows have no clear time.
  const hidden = new Set(dismissed);
  const visible = rows.filter(row => {
    if (hidden.has(row.key)) return false;
    const clearAt = clearAtMs(row);
    return clearAt === null || clearAt > now;
  });
  const shown = [...visible].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 12);
  const counting = visible.some(row => clearAtMs(row) !== null);
  useEffect(() => {
    if (!counting) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [counting]);

  // A row that has left the table (its countdown ended, or it was dismissed) is filed in More > Activity Log, once. Nothing is deleted by this.
  const leaving = rows.filter(row => {
    if (archived.includes(row.key)) return false;
    const clearAt = clearAtMs(row);
    return hidden.has(row.key) || (clearAt !== null && clearAt <= now);
  });
  const leavingKey = leaving.map(row => row.key).join('|');
  useEffect(() => {
    if (!device || !token || !leaving.length) return;
    const batch = leaving.filter(row => !sending.current.has(row.key)).slice(0, 20);
    if (!batch.length) return;
    batch.forEach(row => sending.current.add(row.key));
    const deviceId = device.id;
    const name = device.displayName;
    void (async () => {
      const filed: string[] = [];
      for (const row of batch) {
        try { await archiveToActivityLog(token, deviceId, name, row); filed.push(row.key); } catch { /* stays un-filed; tried again next time the page opens */ } finally { sending.current.delete(row.key); }
      }
      if (filed.length) { setArchived(current => [...current, ...filed]); await markArchived(deviceId, filed); }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leavingKey, device?.id, token]);

  function dismiss(row: TriggerRow) {
    if (!device) return;
    setDismissed(current => (current.includes(row.key) ? current : [...current, row.key]));
    void dismissLocal(device.id, row.key);
  }

  return (
    <View style={styles.panel}>
      <Text style={styles.title}>Device Triggers</Text>

      <View style={styles.formRow}>
        <Text style={styles.label}>Select Device</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Select device" onPress={() => setPicker('device')} style={styles.select}>
          <Text style={styles.selectText} numberOfLines={1}>{device ? device.displayName : (token ? 'No devices' : 'Sign in')}</Text>
          <Ionicons name="chevron-down" size={16} color="#475569" />
        </Pressable>
      </View>
      <View style={styles.formRow}>
        <Text style={styles.label}>Trigger Action</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Trigger action" onPress={() => setPicker('trigger')} style={styles.select}>
          <Text style={styles.selectText} numberOfLines={1}>{trigger.label}</Text>
          <Ionicons name="chevron-down" size={16} color="#475569" />
        </Pressable>
      </View>

      <View style={styles.saveRow}>
        <Pressable accessibilityRole="button" disabled={busy || !device} onPress={save} style={[styles.save, (busy || !device) && styles.disabled]}>
          {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.saveText}>Save</Text>}
        </Pressable>
      </View>
      {message ? <Text style={styles.message}>{message}</Text> : null}

      <Pressable accessibilityRole="button" accessibilityState={{expanded: open}} onPress={() => setOpen(value => !value)} style={styles.tableHead}>
        <Text style={styles.tableTitle}>Trigger Action Performed</Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color="#fff" />
      </Pressable>

      {open ? (
        <View>
          <View style={styles.row}>
            <Text style={[styles.th, styles.cType]}>Type</Text>
            <Text style={[styles.th, styles.cAction]}>Action</Text>
            <Text style={[styles.th, styles.cPurpose]}>File Transfer</Text>
            <Text style={[styles.th, styles.cDate]}>Date</Text>
            <View style={styles.cPlus} />
          </View>
          {loading && !shown.length ? <ActivityIndicator color="#fff" style={styles.pad} /> : null}
          {shown.map(row => {
            const expanded = openRows[row.key] === true;
            const clearAt = clearAtMs(row);
            const left = clearAt === null ? null : Math.max(0, clearAt - now);
            return (
              <View key={row.key} style={styles.item}>
                <View style={styles.row}>
                  <Text style={[styles.td, styles.cType]} numberOfLines={1}>{row.type}</Text>
                  <View style={styles.cAction}>
                    <Text style={[styles.td, row.action === 'Failed' && styles.bad]} numberOfLines={1}>{row.action}</Text>
                    {left !== null ? <Text style={styles.clears} numberOfLines={1}>clears {clock(left)}</Text> : null}
                  </View>
                  <Text style={[styles.td, styles.cPurpose]} numberOfLines={1}>{row.purpose}</Text>
                  <Text style={[styles.td, styles.cDate]} numberOfLines={1}>{mmddyyyy(row.at)}</Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={expanded ? `Hide what ${row.type} did` : `Show what ${row.type} did`}
                    accessibilityState={{expanded}}
                    hitSlop={10}
                    onPress={() => setOpenRows(current => ({...current, [row.key]: !expanded}))}
                    style={styles.cPlus}>
                    <Text style={styles.plus}>{expanded ? '−' : '+'}</Text>
                  </Pressable>
                </View>
                {expanded ? (
                  <View>
                    {row.fix ? <FixBlock fix={row.fix} name={device?.displayName ?? ''} /> : null}
                    <Text style={styles.explain}>{explainRow(row)}</Text>
                    <View style={styles.footer}>
                      <Text style={styles.footerText}>{left !== null ? `Clears in ${clock(left)}` : row.action === 'In-Queue' ? 'Stays until the device acts on it.' : 'Stays until you dismiss it.'}</Text>
                      <Pressable accessibilityRole="button" accessibilityLabel={`Dismiss ${row.type}`} hitSlop={10} onPress={() => dismiss(row)}>
                        <Text style={styles.dismiss}>Dismiss</Text>
                      </Pressable>
                    </View>
                  </View>
                ) : null}
              </View>
            );
          })}
          {!loading && !shown.length ? <Text style={styles.empty}>{device ? 'Nothing to show. Finished results clear themselves after a few minutes; commands stay in the device\'s Details > Commands.' : 'Select a device to see its triggers.'}</Text> : null}
          {shown.length ? <Text style={styles.tableNote}>Finished results clear 10 minutes after they succeed (5 for a notice). Pending and refused ones stay until you dismiss them. A cleared or dismissed result is filed in More → Activity Log; nothing is deleted.</Text> : null}
        </View>
      ) : null}

      <Modal visible={picker !== null} transparent animationType="fade" onRequestClose={() => setPicker(null)}>
        <Pressable style={styles.backdrop} onPress={() => setPicker(null)}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>{picker === 'device' ? 'Select Device' : 'Trigger Action'}</Text>
            <ScrollView>
              {picker === 'device'
                ? devices.map(item => (
                    <Pressable key={item.id} accessibilityRole="button" onPress={() => { setDevice(item); setPicker(null); setMessage(''); }} style={styles.option}>
                      <Text style={[styles.optionText, device?.id === item.id && styles.optionOn]}>{item.displayName}</Text>
                    </Pressable>
                  ))
                : TRIGGERS.map(item => (
                    <Pressable key={item.id} accessibilityRole="button" onPress={() => { setTrigger(item); setPicker(null); setMessage(''); }} style={styles.option}>
                      <Text style={[styles.optionText, trigger.id === item.id && styles.optionOn]}>{item.label}</Text>
                    </Pressable>
                  ))}
              {picker === 'device' && !devices.length ? <Text style={styles.optionText}>No devices registered.</Text> : null}
            </ScrollView>
          </View>
        </Pressable>
      </Modal>

      <Modal visible={caseOpen} transparent animationType="slide" onRequestClose={() => setCaseOpen(false)}>
        <View style={styles.backdrop}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Lodge a case · {device?.displayName}</Text>
            <Text style={styles.hint}>Reporting a device missing or stolen locks it, starts a recovery case and blocks transferring it. You will be asked for your password.</Text>
            <View style={styles.kindRow}>
              {(['MISSING', 'STOLEN'] as const).map(kind => (
                <Pressable key={kind} accessibilityRole="radio" accessibilityState={{selected: caseKind === kind}} onPress={() => setCaseKind(kind)} style={[styles.kind, caseKind === kind && styles.kindOn]}>
                  <Text style={[styles.optionText, caseKind === kind && styles.optionOn]}>{kind === 'MISSING' ? 'Missing' : 'Stolen'}</Text>
                </Pressable>
              ))}
            </View>
            <TextInput value={caseText} onChangeText={setCaseText} multiline maxLength={1000} placeholder="What happened?" placeholderTextColor="#7f91ab" style={styles.input} />
            <View style={styles.kindRow}>
              <Pressable accessibilityRole="button" onPress={() => setCaseOpen(false)} style={[styles.kind, styles.flex]}><Text style={styles.optionText}>Cancel</Text></Pressable>
              <Pressable accessibilityRole="button" disabled={busy || caseText.trim().length < 5} onPress={() => { setCaseOpen(false); void execute('CASE', {type: caseKind, description: caseText}).then(() => setCaseText('')); }} style={[styles.kindPrimary, styles.flex, (busy || caseText.trim().length < 5) && styles.disabled]}>
                <Text style={styles.saveText}>Lodge case</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <StepUpPasswordModal {...stepUpModalProps} />

      {device ? (
        <>
          <DeviceOwnershipModal visible={sheet === 'OWNERSHIP'} deviceId={device.id} deviceName={device.displayName} onClose={() => setSheet(null)} token={token} />
          <DeviceTransferModal visible={sheet === 'TRANSFER'} mode="send" deviceId={device.id} deviceName={device.displayName} onClose={() => { setSheet(null); void refresh(); }} />
          <DeviceDetailsModal visible={sheet === 'DETAILS'} deviceId={device.id} deviceName={device.displayName} onClose={() => setSheet(null)} onChanged={() => void refresh()} runWithStepUp={runWithStepUp} />
          <DevicePhotosModal visible={sheet === 'PHOTOS'} deviceId={device.id} deviceName={device.displayName} token={token} onClose={() => setSheet(null)} />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {backgroundColor: '#1F4573', borderRadius: 14, padding: 10, gap: 6},
  title: {color: '#fff', fontSize: 14, fontWeight: '700'},
  formRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 2},
  label: {color: '#fff', fontSize: 12, fontWeight: '700', flexShrink: 0},
  select: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#fff', borderRadius: 3, width: '58%', minHeight: 34, paddingHorizontal: 8},
  selectText: {color: '#0f172a', fontSize: 12, flex: 1},
  saveRow: {alignItems: 'flex-end', paddingRight: 0},
  save: {minWidth: 72, minHeight: 32, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, borderRadius: 8, borderWidth: 1, borderColor: 'rgba(255,255,255,0.55)'},
  saveText: {color: '#fff', fontSize: 14, fontWeight: '800'},
  disabled: {opacity: 0.45},
  message: {color: '#dbeafe', fontSize: 11, lineHeight: 15},
  tableHead: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 2, paddingVertical: 4},
  tableTitle: {color: '#fff', fontSize: 12, fontWeight: '700'},
  item: {borderBottomColor: 'rgba(255,255,255,0.18)', borderBottomWidth: StyleSheet.hairlineWidth},
  row: {flexDirection: 'row', alignItems: 'center', paddingVertical: 5, gap: 4},
  plus: {color: '#fff', fontSize: 18, fontWeight: '800', textAlign: 'center'},
  explain: {color: '#dbeafe', fontSize: 11, lineHeight: 16, paddingBottom: 8, paddingRight: 6},
  th: {color: '#fff', fontSize: 10, fontWeight: '700', textDecorationLine: 'underline'},
  td: {color: '#fff', fontSize: 11, fontWeight: '600'},
  bad: {color: '#fecaca'},
  cType: {width: '20%'},
  cAction: {width: '19%'},
  clears: {color: '#bfdbfe', fontSize: 9, marginTop: 1},
  footer: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingBottom: 8, paddingRight: 6},
  footerText: {color: '#bfdbfe', fontSize: 10},
  dismiss: {color: '#fff', fontSize: 11, fontWeight: '800', textDecorationLine: 'underline'},
  tableNote: {color: '#bfdbfe', fontSize: 10, lineHeight: 14, paddingTop: 6},
  cPurpose: {width: '29%'},
  cDate: {width: '21%'},
  cPlus: {width: '9%', alignItems: 'center', justifyContent: 'center'},
  empty: {color: '#dbeafe', fontSize: 11, paddingVertical: 6},
  fixCard: {marginTop: 6, marginBottom: 6, borderRadius: 10, overflow: 'hidden', backgroundColor: '#0b1a2d', borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)'},
  fixHead: {paddingHorizontal: 10, paddingTop: 8, paddingBottom: 6},
  fixTitle: {color: '#fff', fontSize: 13, fontWeight: '800'},
  fixAge: {color: '#9ed0ff', fontSize: 11, marginTop: 1},
  fixMap: {height: 150, backgroundColor: '#020b16'},
  fixFoot: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 10, paddingVertical: 8},
  fixCoords: {color: '#dbeafe', fontSize: 11, flex: 1},
  fixButton: {flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: '#2563eb', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6},
  fixButtonText: {color: '#fff', fontSize: 12, fontWeight: '800'},
  pad: {paddingVertical: 10},
  backdrop: {flex: 1, backgroundColor: 'rgba(3,10,22,0.7)', justifyContent: 'center', padding: 24},
  sheet: {backgroundColor: '#0b1a2d', borderRadius: 14, padding: 14, maxHeight: '80%', gap: 8},
  sheetTitle: {color: '#fff', fontSize: 15, fontWeight: '800'},
  option: {paddingVertical: 11, borderBottomColor: '#14283f', borderBottomWidth: 1},
  optionText: {color: '#c7d4e6', fontSize: 14},
  optionOn: {color: '#fff', fontWeight: '800'},
  hint: {color: '#9db0c8', fontSize: 12, lineHeight: 17},
  kindRow: {flexDirection: 'row', gap: 8},
  kind: {flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: 10, borderWidth: 1, borderColor: '#27476b'},
  kindOn: {borderColor: '#3b7cff', backgroundColor: '#17376e'},
  kindPrimary: {alignItems: 'center', paddingVertical: 10, borderRadius: 10, backgroundColor: '#2563eb'},
  flex: {flex: 1},
  input: {borderWidth: 1, borderColor: '#27476b', borderRadius: 10, color: '#fff', padding: 10, minHeight: 80, textAlignVertical: 'top', fontSize: 14},
});
