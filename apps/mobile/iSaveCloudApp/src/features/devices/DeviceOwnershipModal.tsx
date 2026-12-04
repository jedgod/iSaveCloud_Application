import React, {useCallback, useEffect, useState} from 'react';
import {ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {Ionicons} from '@expo/vector-icons';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {formatWhen, generateOwnershipProof, loadDeviceDetails, type DeviceDetails} from '../../services/deviceDetails.service';
import OwnershipProofStep from './OwnershipProofStep';
import {uploadOwnershipDocument, type OwnershipUploadResult} from './ownershipDocument.service';
import {normalizePurchaseDate, validateOwnershipDocuments} from './receipt.validation';
import type {OwnershipDocumentDraft} from './receipt.types';

const MATCH_TEXT: Record<OwnershipUploadResult['identifierMatch'], string> = {
  MATCH: 'The serial number / IMEI on the document matches this device.',
  NO_MATCH: 'The serial number / IMEI on the document does NOT match the one on record. Check both before relying on it.',
  NOT_PROVIDED: 'No serial number / IMEI was entered from the document, so it could not be matched.',
  NOTHING_ON_RECORD: 'This device has no serial number or IMEI recorded yet, so the document could not be matched. Add them in My Devices, then upload again if needed.',
};

type Props = {visible: boolean; deviceId: string; deviceName: string; onClose: () => void; onProof?: () => void; token?: string};

/** Ownership for one device: how well it is documented, and a proof code the owner can hand to a buyer or the police. Codes are recorded by the server. */
export default function DeviceOwnershipModal({visible, deviceId, deviceName, onClose, onProof, token}: Props) {
  const insets = useSafeAreaInsets();
  const [details, setDetails] = useState<DeviceDetails | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [drafts, setDrafts] = useState<OwnershipDocumentDraft[]>([]);
  const [uploaded, setUploaded] = useState<OwnershipUploadResult[]>([]);

  const load = useCallback(async () => {
    setBusy(true); setMessage('');
    try { setDetails(await loadDeviceDetails(deviceId)); } catch (error) { setMessage(error instanceof Error ? error.message : 'The ownership details could not be loaded.'); } finally { setBusy(false); }
  }, [deviceId]);

  useEffect(() => {
    if (visible) void load(); else { setDetails(null); setCode(''); setMessage(''); setDrafts([]); setUploaded([]); } // nothing outlives the screen
  }, [visible, load]);

  async function uploadProof() {
    if (!token || !drafts.length) return;
    const documents = drafts.map(item => ({...item, metadata: {...item.metadata, purchaseDate: normalizePurchaseDate(item.metadata.purchaseDate)}}));
    const problem = validateOwnershipDocuments(documents);
    if (problem) return setMessage(problem);
    setBusy(true); setMessage(''); setUploaded([]);
    const done: OwnershipUploadResult[] = [];
    try {
      for (const item of documents) done.push(await uploadOwnershipDocument(token, deviceId, item));
      setDrafts([]); setUploaded(done); await load();
    } catch (error) {
      setUploaded(done); // the ones that went through are kept; the rest stay in the list to retry
      setDrafts(documents.slice(done.length));
      setMessage(error instanceof Error ? error.message : 'The document could not be uploaded.');
    } finally { setBusy(false); }
  }

  async function makeCode() {
    setBusy(true); setMessage('');
    try { setCode((await generateOwnershipProof(deviceId)).proofCode); onProof?.(); } catch (error) { setMessage(error instanceof Error ? error.message : 'The proof code could not be created.'); } finally { setBusy(false); }
  }

  const meta = details?.registrationMetadata;
  const rows: Array<[string, string | undefined]> = [
    ['Registration', meta?.registrationStatus],
    ['Ownership score', meta?.ownershipScore == null ? undefined : `${meta.ownershipScore}%`],
    ['Ownership type', meta?.ownershipType || undefined],
    ['Purchased', meta?.purchaseDate ? formatWhen(meta.purchaseDate) : undefined],
    ['Country', meta?.purchaseCountry || undefined],
    ['Carrier', meta?.carrier || undefined],
    ['Serial', meta?.serialNumberMasked || details?.serialNumber || undefined],
    ['IMEI', meta?.imei1Masked || details?.imei || undefined],
    ['Verified', meta?.ownershipVerifiedAt ? formatWhen(meta.ownershipVerifiedAt) : 'Not verified yet'],
    ['Secure ID', details?.secureDeviceId],
  ];

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, {paddingBottom: Math.max(insets.bottom, 0) + 56}]}>
          <View style={styles.header}>
            <Text style={styles.title} numberOfLines={1}>Ownership · {deviceName}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose}><Ionicons name="close" size={22} color="#fff" /></Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.body}>
            {busy && !details ? <ActivityIndicator color="#5ea0ff" /> : null}
            {message ? <Text style={styles.message}>{message}</Text> : null}
            {rows.filter(([, value]) => value).map(([label, value]) => (
              <View key={label} style={styles.row}><Text style={styles.key}>{label}</Text><Text style={styles.value} numberOfLines={1}>{value}</Text></View>
            ))}
            {token ? (
              <View style={styles.uploadBox}>
                <Text style={styles.sectionTitle}>Upload ownership proof</Text>
                <Text style={styles.hint}>A receipt, invoice, warranty card or photo. A reviewer checks it; uploading alone does not verify the device.</Text>
                <OwnershipProofStep documents={drafts} onChange={setDrafts} token={token} />
                {drafts.length ? (
                  <Pressable accessibilityRole="button" disabled={busy} onPress={() => void uploadProof()} style={[styles.primary, busy && styles.disabled]}>
                    <Text style={styles.primaryText}>{busy ? 'Uploading…' : `Upload ${drafts.length} document${drafts.length === 1 ? '' : 's'}`}</Text>
                  </Pressable>
                ) : null}
                {uploaded.map(item => (
                  <View key={item.id} style={styles.codeBox}>
                    <Text style={styles.value}>Uploaded · {item.verificationStatus.replace(/_/g, ' ').toLowerCase()}{item.ownershipScore == null ? '' : ` · score ${item.ownershipScore}`}</Text>
                    <Text style={[styles.hint, item.identifierMatch === 'NO_MATCH' && {color: '#ffd9a0'}]}>{MATCH_TEXT[item.identifierMatch]}</Text>
                  </View>
                ))}
              </View>
            ) : null}
            <Text style={styles.hint}>A proof code shows that this device is registered to your account. Give it only to someone who needs it (a buyer, the police).</Text>
            {code ? (
              <View style={styles.codeBox}><Text style={styles.key}>Proof code</Text><Text selectable style={styles.code}>{code}</Text></View>
            ) : null}
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => void makeCode()} style={[styles.primary, busy && styles.disabled]}>
              <Text style={styles.primaryText}>{code ? 'Generate another code' : 'Generate proof code'}</Text>
            </Pressable>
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
  body: {padding: 14, gap: 8},
  row: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingVertical: 6, borderBottomColor: '#14283f', borderBottomWidth: 1},
  key: {color: '#9db0c8', fontSize: 12},
  value: {color: '#fff', fontSize: 13, fontWeight: '600', flexShrink: 1, textAlign: 'right'},
  hint: {color: '#9db0c8', fontSize: 12, lineHeight: 17, marginTop: 6},
  message: {color: '#ffd9a0', fontSize: 12},
  uploadBox: {gap: 8, borderWidth: 1, borderColor: '#1b3350', borderRadius: 12, padding: 10, marginVertical: 6},
  sectionTitle: {color: '#fff', fontSize: 14, fontWeight: '800'},
  codeBox: {borderWidth: 1, borderColor: '#1b3350', borderRadius: 10, padding: 10, gap: 4, backgroundColor: '#0e2138'},
  code: {color: '#9ed0ff', fontFamily: 'monospace', fontSize: 16, fontWeight: '700'},
  primary: {backgroundColor: '#2563eb', borderRadius: 10, paddingVertical: 11, alignItems: 'center', marginTop: 4},
  primaryText: {color: '#fff', fontWeight: '800'},
  disabled: {opacity: 0.45},
});
