import React, {useCallback, useEffect, useState} from 'react';
import {ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import {Ionicons} from '@expo/vector-icons';
import {
  acceptTransfer, cancelTransfer, declineTransfer, listTransfers, OPEN_TRANSFER_STATES, RECEIVE_CONSEQUENCES, secretFromInvitation, startTransfer, TRANSFER_CONSEQUENCES,
  transferErrorMessage, type DeviceTransfer, type StartedTransfer,
} from '../../services/deviceTransfer.service';
import {tokenVault} from '../../security/tokenVault';
import {thisDeviceId} from '../../security/deviceKey';
import {enrollDeviceKey} from '../../services/deviceEnrollment';
import {useStepUp} from '../auth/useStepUp';
import {ApiError} from '../../services/api-errors';
import {StepUpPasswordModal} from '../auth/components/StepUpPasswordModal';

type Props =
  | {visible: boolean; mode: 'send'; deviceId: string; deviceName: string; onClose: () => void; invitation?: undefined}
  | {visible: boolean; mode: 'receive'; invitation?: string; onClose: () => void; deviceId?: undefined; deviceName?: undefined};

/**
 * Ownership transfer from the phone. Sending: explains the consequences, needs an explicit confirmation and a fresh two-step check (the server insists),
 * then shows the one-time invitation once. Receiving: paste or open the invitation, read what it means, accept or decline. Accepting does not make the person
 * the owner: they must then enroll the device itself. The secret lives in component state only for the duration of the screen.
 */
export default function DeviceTransferModal(props: Props) {
  const {visible, onClose} = props;
  const [token, setToken] = useState('');
  useEffect(() => { if (visible) void tokenVault.load().then(session => setToken(session?.accessToken || '')).catch(() => undefined); }, [visible]);
  const {runWithStepUp, stepUpModalProps} = useStepUp(token);

  const [email, setEmail] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [started, setStarted] = useState<StartedTransfer | null>(null);
  const [transfers, setTransfers] = useState<DeviceTransfer[]>([]);
  const [pasted, setPasted] = useState('');
  const [done, setDone] = useState('');
  const [enrollHere, setEnrollHere] = useState(false); // the accepted device is this phone: offer to enroll it now

  const sendMode = props.mode === 'send';
  const deviceId = props.mode === 'send' ? props.deviceId : '';

  const load = useCallback(async () => {
    if (!sendMode || !deviceId) return;
    try { setTransfers(await listTransfers(deviceId)); } catch { setTransfers([]); }
  }, [sendMode, deviceId]);

  useEffect(() => {
    if (visible) { void load(); if (props.mode === 'receive' && props.invitation) setPasted(props.invitation); }
    else { setEmail(''); setConfirmed(false); setStarted(null); setTransfers([]); setPasted(''); setMessage(''); setDone(''); } // nothing outlives the screen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, load]);

  const open = transfers.find(t => OPEN_TRANSFER_STATES.has(t.state));
  const secret = secretFromInvitation(pasted);

  async function run(action: () => Promise<void>) {
    setBusy(true); setMessage('');
    try { await action(); } catch (error) { setMessage(transferErrorMessage(error)); } finally { setBusy(false); }
  }

  const start = () => run(async () => {
    if (!confirmed) { setMessage('Tick the box to confirm you understand.'); return; }
    setStarted(await runWithStepUp(() => startTransfer(deviceId, email)));
    setEmail(''); setConfirmed(false);
    await load();
  });
  const cancel = (id: string) => run(async () => { await cancelTransfer(id); setStarted(null); await load(); });
  const accept = () => run(async () => {
    if (!secret) { setMessage('That does not look like a transfer invitation.'); return; }
    const accepted = await runWithStepUp(() => acceptTransfer(secret));
    const here = await thisDeviceId().catch(() => '');
    setEnrollHere(Boolean(here) && accepted.transfer.deviceId === here);
    setPasted(''); setDone('Accepted. You are not the owner yet: the transfer finishes when the device itself is enrolled, from the device, signed in to your account. The offer stays open for 24 hours.');
  });
  // Rotate, never "already enrolled": the previous owner's key is still in this phone's keystore until a new attested key replaces it.
  const enrollNow = () => run(async () => {
    const result = await runWithStepUp(async () => {
      const outcome = await enrollDeviceKey({rotate: true});
      if (outcome.status === 'needs-step-up') throw new ApiError('Verify your two-step code to continue.', 403, 'MFA_STEP_UP_REQUIRED');
      return outcome;
    });
    if (result.status === 'enrolled' || result.status === 'rotated') { setEnrollHere(false); setDone('Done. This device is now yours and starts as a new, unverified device. Set its location consent from Registration Location.'); }
    else setMessage(result.reason || 'The device could not be enrolled. It must be unlocked, online and on your account.');
  });
  const decline = () => run(async () => {
    if (!secret) { setMessage('That does not look like a transfer invitation.'); return; }
    await declineTransfer(secret);
    setPasted(''); setDone('You declined the transfer. The current owner has been told.');
  });

  const consequences = sendMode ? TRANSFER_CONSEQUENCES : RECEIVE_CONSEQUENCES;
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title} numberOfLines={1}>{sendMode ? `Transfer ${props.deviceName}` : 'Receive a device'}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose}><Ionicons name="close" size={22} color="#fff" /></Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.body}>
            {consequences.map(line => <Text key={line} style={styles.bullet}>{'•  '}{line}</Text>)}

            {sendMode && started ? (
              <View style={styles.notice}>
                <Text style={styles.strong}>Invitation created. Share it once, privately, with the recipient:</Text>
                <Text selectable style={styles.mono}>{started.link}</Text>
                <Text style={styles.hint}>Shown only now and cannot be recovered. It works once, only for the recipient's verified account, and expires in 24 hours.</Text>
                <Pressable accessibilityRole="button" onPress={() => setStarted(null)} style={styles.secondary}><Text style={styles.secondaryText}>I have shared it</Text></Pressable>
              </View>
            ) : null}

            {sendMode && open ? (
              <View style={styles.notice}>
                <Text style={styles.strong}>Transfer status: {open.state}</Text>
                {open.state === 'ACCEPTED' ? <Text style={styles.hint}>The recipient accepted. It completes when they enroll the device.</Text> : null}
                <Pressable accessibilityRole="button" disabled={busy} onPress={() => void cancel(open.id)} style={styles.secondary}><Text style={styles.secondaryText}>Cancel transfer</Text></Pressable>
              </View>
            ) : null}

            {sendMode && !open && !started ? (
              <View style={styles.form}>
                <Text style={styles.label}>Recipient's e-mail address</Text>
                <TextInput value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" style={styles.input} placeholder="recipient@example.com" placeholderTextColor="#6b809a" />
                <Pressable accessibilityRole="checkbox" accessibilityState={{checked: confirmed}} onPress={() => setConfirmed(value => !value)} style={styles.checkRow}>
                  <Ionicons name={confirmed ? 'checkbox' : 'square-outline'} size={22} color="#5ea0ff" />
                  <Text style={styles.checkText}>I understand what this does and that a completed transfer is not reversed automatically.</Text>
                </Pressable>
                <Pressable accessibilityRole="button" disabled={busy || !confirmed || !email.trim()} onPress={() => void start()} style={[styles.primary, (busy || !confirmed || !email.trim()) && styles.disabled]}>
                  <Text style={styles.primaryText}>Start transfer</Text>
                </Pressable>
              </View>
            ) : null}

            {!sendMode && !done ? (
              <View style={styles.form}>
                <Text style={styles.label}>Invitation</Text>
                <TextInput value={pasted} onChangeText={setPasted} autoCapitalize="none" autoCorrect={false} multiline style={[styles.input, styles.multi]} placeholder="Paste the invitation link" placeholderTextColor="#6b809a" />
                <View style={styles.row}>
                  <Pressable accessibilityRole="button" disabled={busy || !secret} onPress={() => void accept()} style={[styles.primary, styles.flex, (busy || !secret) && styles.disabled]}><Text style={styles.primaryText}>Accept transfer</Text></Pressable>
                  <Pressable accessibilityRole="button" disabled={busy || !secret} onPress={() => void decline()} style={[styles.secondary, styles.flex]}><Text style={styles.secondaryText}>Decline</Text></Pressable>
                </View>
              </View>
            ) : null}

            {done ? <Text accessibilityRole="alert" style={styles.strong}>{done}</Text> : null}
            {enrollHere ? (
              <Pressable accessibilityRole="button" disabled={busy} onPress={() => void enrollNow()} style={[styles.primary, busy && styles.disabled]}><Text style={styles.primaryText}>Enroll this device now</Text></Pressable>
            ) : null}
            {busy ? <ActivityIndicator color="#5ea0ff" /> : null}
            {message ? <Text accessibilityRole="alert" style={styles.error}>{message}</Text> : null}
          </ScrollView>
        </View>
      </View>
      <StepUpPasswordModal {...stepUpModalProps} />
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {flex: 1, backgroundColor: 'rgba(3,10,22,0.7)', justifyContent: 'flex-end'},
  sheet: {backgroundColor: '#0b1a2d', borderTopLeftRadius: 18, borderTopRightRadius: 18, maxHeight: '90%', paddingBottom: 12},
  header: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12, borderBottomColor: '#1b3350', borderBottomWidth: 1},
  title: {color: '#fff', fontSize: 16, fontWeight: '800', flex: 1, marginRight: 12},
  body: {padding: 16, gap: 10},
  bullet: {color: '#c7d4e6', fontSize: 13, lineHeight: 19},
  notice: {borderWidth: 1, borderColor: '#1b3350', borderRadius: 12, padding: 12, gap: 8, backgroundColor: '#0e2138'},
  strong: {color: '#fff', fontWeight: '700', fontSize: 14, lineHeight: 20},
  mono: {color: '#9ed0ff', fontFamily: 'monospace', fontSize: 12},
  hint: {color: '#9db0c8', fontSize: 12, lineHeight: 17},
  form: {gap: 10, marginTop: 4},
  label: {color: '#c7d4e6', fontSize: 13},
  input: {borderWidth: 1, borderColor: '#27476b', borderRadius: 10, color: '#fff', paddingHorizontal: 12, paddingVertical: 10, fontSize: 14},
  multi: {minHeight: 70, textAlignVertical: 'top'},
  checkRow: {flexDirection: 'row', gap: 10, alignItems: 'flex-start'},
  checkText: {color: '#c7d4e6', fontSize: 13, flex: 1, lineHeight: 18},
  row: {flexDirection: 'row', gap: 10},
  flex: {flex: 1},
  primary: {backgroundColor: '#2563eb', borderRadius: 12, paddingVertical: 12, alignItems: 'center'},
  primaryText: {color: '#fff', fontWeight: '800'},
  secondary: {borderWidth: 1, borderColor: '#27476b', borderRadius: 12, paddingVertical: 12, alignItems: 'center', paddingHorizontal: 12},
  secondaryText: {color: '#c7d4e6', fontWeight: '700'},
  disabled: {opacity: 0.45},
  error: {color: '#ffb4b4', fontSize: 13},
});
