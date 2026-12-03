import React, {useEffect, useState} from 'react';
import {ActivityIndicator, Alert, Image, Linking, Platform, Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput, View} from 'react-native';
import {Ionicons} from '@expo/vector-icons';

import {
  createDefaultDevicePayload,
  detectCurrentMobileDevice,
  registerDevice,
  type DeviceRegistrationPayload,
  type RegisteredDevice,
} from './device.service';
import OwnershipProofStep from './OwnershipProofStep';
import type {OwnershipDocumentDraft} from './receipt.types';
import {normalizePurchaseDate, validateOwnershipDocuments} from './receipt.validation';
import {useI18n} from '../../i18n/I18nProvider';
import {rememberCurrentDeviceId} from '../../services/currentDeviceIdentity';
import {currentMobilePlatform} from '../../services/devicePlatform';
import {createRegistrationPairing, handleRegistrationLink, parseNfcPairingLink, recordRegistrationLocation, REGISTRATION_CONSENT_TEXT} from './registrationLocation.service';
import {nfcState, nfcStateMessage, openNfcSettings, readPairingTag, writePairingTag, type NfcState} from '../../services/nfc.service';

type Props = {onRegistered?: (device?: RegisteredDevice) => void; scrollable?: boolean; token?: string};
type Step = 'detect' | 'manual' | 'proof' | 'review' | 'submitting' | 'complete';
type TextFieldKey = Exclude<keyof DeviceRegistrationPayload, 'ownershipConfirmed'>;
type ManualField = {fieldKey: TextFieldKey; label: string; placeholder?: string; keyboardType?: 'default' | 'number-pad' | 'decimal-pad'};
type FieldCheck = {message: string; valid: boolean};

const manualFields: ManualField[] = [
  {fieldKey: 'serialNumber', label: 'Serial Number', placeholder: 'Enter manually'},
  {fieldKey: 'imei', label: 'IMEI 1', keyboardType: 'number-pad'},
  {fieldKey: 'imei2', label: 'IMEI 2', keyboardType: 'number-pad'},
  {fieldKey: 'eid', label: 'EID', keyboardType: 'number-pad'},
  {fieldKey: 'iccid', label: 'ICCID', keyboardType: 'number-pad'},
  {fieldKey: 'carrier', label: 'Carrier'},
  {fieldKey: 'purchaseDate', label: 'Purchase Date', placeholder: 'YYYY-MM-DD'},
  {fieldKey: 'purchaseCountry', label: 'Purchase Country'},
  {fieldKey: 'color', label: 'Device Color'},
  {fieldKey: 'purchasedCapacity', label: 'Purchased Capacity', placeholder: 'e.g. 256 GB'},
  {fieldKey: 'notes', label: 'Notes (Optional)'},
];

function hasText(value?: string | null) { return Boolean(value?.trim()); }
function digitsOnly(value: string) { return value.replace(/\D/g, ''); }
function titleCase(value: string) { return value.trim().replace(/\s+/g, ' ').toLowerCase().replace(/\b\w/g, letter => letter.toUpperCase()); }
function luhnCheckDigit(prefix: string) {
  const parity = (prefix.length + 1) % 2;
  const sum = prefix.split('').reduce((total, character, index) => {
    let digit = Number(character);
    if (index % 2 === parity) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    return total + digit;
  }, 0);
  return String((10 - (sum % 10)) % 10);
}
function hasValidLuhn(value: string) {
  if (!/^\d+$/.test(value)) return false;
  return luhnCheckDigit(value.slice(0, -1)) === value.slice(-1);
}
function normalizeDate(value: string): string | null {
  const parts = value.trim().split(/[-/.]/).map(part => part.trim());
  if (parts.length !== 3) return null;
  const first = parts[0] || '';
  const second = parts[1] || '';
  const third = parts[2] || '';
  const [year, month, day] = first.length === 4 ? [first, second, third] : [third, first, second];
  if (!/^\d{4}$/.test(year) || !/^\d{1,2}$/.test(month) || !/^\d{1,2}$/.test(day)) return null;
  const normalized = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  const parsed = new Date(`${normalized}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== normalized ? null : normalized;
}
function checkManualValue(fieldKey: TextFieldKey, rawValue: string): {check: FieldCheck; value: string} {
  const trimmed = rawValue.trim();
  if (!trimmed) return {value: '', check: {valid: false, message: 'Enter a value, then tap Auto-detect to check it.'}};

  if (fieldKey === 'serialNumber') {
    const value = trimmed.toUpperCase().replace(/\s+/g, '');
    return {value, check: {valid: value.length >= 4 && value.length <= 40, message: value.length >= 4 && value.length <= 40 ? 'Serial number normalized and checked.' : 'Serial number must contain 4–40 characters.'}};
  }
  if (fieldKey === 'imei' || fieldKey === 'imei2') {
    const digits = digitsOnly(trimmed);
    if (digits.length === 14) {
      const value = `${digits}${luhnCheckDigit(digits)}`;
      return {value, check: {valid: true, message: 'The 14 digits you typed were completed with the calculated 15th check digit. Confirm it matches *#06#.'}};
    }
    if (digits.length !== 15) return {value: digits, check: {valid: false, message: 'IMEI must contain 14 base digits or 15 complete digits.'}};
    if (hasValidLuhn(digits)) return {value: digits, check: {valid: true, message: 'IMEI length and checksum are valid.'}};
    // Never rewrite a number the owner typed to make it pass: a wrong check digit usually means a mistyped digit somewhere.
    return {value: digits, check: {valid: false, message: 'That IMEI does not pass its check digit. Re-check each digit against *#06# or the phone box; it was not changed.'}};
  }
  if (fieldKey === 'eid') {
    const value = digitsOnly(trimmed);
    return {value, check: {valid: value.length === 32, message: value.length === 32 ? 'EID format is valid.' : 'EID must contain exactly 32 digits.'}};
  }
  if (fieldKey === 'iccid') {
    const digits = digitsOnly(trimmed);
    if (digits.length < 18 || digits.length > 22) return {value: digits, check: {valid: false, message: 'ICCID must contain 18–22 digits.'}};
    if (hasValidLuhn(digits)) return {value: digits, check: {valid: true, message: 'ICCID format and checksum are valid.'}};
    return {value: digits, check: {valid: false, message: 'That ICCID does not pass its check digit. Re-check each digit on the SIM card; it was not changed.'}};
  }
  if (fieldKey === 'purchaseDate') {
    const value = normalizeDate(trimmed);
    return value ? {value, check: {valid: true, message: 'Purchase date standardized to YYYY-MM-DD.'}} : {value: trimmed, check: {valid: false, message: 'Enter a real date as YYYY-MM-DD or MM/DD/YYYY.'}};
  }
  if (fieldKey === 'purchasedCapacity') {
    const match = trimmed.match(/(\d+(?:\.\d+)?)\s*(TB|GB|MB)?/i);
    if (!match) return {value: trimmed, check: {valid: false, message: 'Enter storage capacity, for example 128 GB.'}};
    const value = `${match[1]} ${(match[2] || 'GB').toUpperCase()}`;
    return {value, check: {valid: true, message: 'Storage capacity standardized.'}};
  }
  if (fieldKey === 'carrier' || fieldKey === 'purchaseCountry' || fieldKey === 'color') {
    const value = titleCase(trimmed);
    return {value, check: {valid: value.length >= 2, message: value.length >= 2 ? `${fieldKey === 'carrier' ? 'Carrier' : fieldKey === 'color' ? 'Device color' : 'Purchase country'} normalized and checked.` : 'Enter at least two characters.'}};
  }

  const value = trimmed.replace(/\s+/g, ' ');
  return {value, check: {valid: true, message: 'Value normalized and checked.'}};
}
function hasOwnershipProof(payload: DeviceRegistrationPayload) {
  return hasText(payload.serialNumber) || hasText(payload.imei) || hasText(payload.imei2) ||
    payload.ownershipDocuments.length > 0;
}

export default function RegisterDeviceScreen({onRegistered, scrollable = false, token}: Props): React.JSX.Element {
  const {t, tx} = useI18n();
  const [payload, setPayload] = useState(createDefaultDevicePayload());
  const [step, setStep] = useState<Step>('detect');
  const [message, setMessage] = useState('');
  const [fieldChecks, setFieldChecks] = useState<Partial<Record<TextFieldKey, FieldCheck>>>({});
  const [loading, setLoading] = useState(true);
  const [registered, setRegistered] = useState<RegisteredDevice | null>(null);
  // R8.3: optional, off by default; registration never depends on it.
  const [recordLocation, setRecordLocation] = useState(false);
  const [locationNote, setLocationNote] = useState('');
  // R8.6: NFC is an optional transport. 'ready' shows the buttons; a phone without NFC (or an app build without the module) hides them and says QR is the way.
  const [nfc, setNfc] = useState<NfcState>('no-module');
  useEffect(() => { void nfcState().then(setNfc).catch(() => setNfc('error')); }, []);
  async function explainNfc(state: NfcState) {
    if (state === 'disabled') Alert.alert('NFC is off', nfcStateMessage(state), [{text: 'Not now', style: 'cancel'}, {text: 'Open settings', onPress: () => void openNfcSettings()}]);
    else Alert.alert('NFC', nfcStateMessage(state));
  }
  async function writeTag(deviceId: string) {
    const state = await nfcState(); setNfc(state);
    if (state !== 'ready') { await explainNfc(state); return; }
    try {
      // The tag holds only a short-lived, single-use opaque token for this device; the person confirms location consent on the phone that taps it.
      const pairing = await createRegistrationPairing(deviceId, 'NFC');
      const result = await writePairingTag(pairing.link);
      Alert.alert('NFC tag', result.message);
    } catch (error) { Alert.alert('NFC tag', error instanceof Error ? error.message : 'The tag could not be prepared.'); }
  }
  async function scanTag() {
    const state = await nfcState(); setNfc(state);
    if (state !== 'ready') { await explainNfc(state); return; }
    const result = await readPairingTag();
    const link = parseNfcPairingLink(result.uri);
    if (link) await handleRegistrationLink(link, 'NFC'); else Alert.alert('NFC tag', result.message);
  }

  function setField(key: TextFieldKey) {
    return (value: string) => {
      setPayload(current => ({...current, [key]: value}));
      setFieldChecks(current => ({...current, [key]: undefined}));
    };
  }

  async function autoCheckField(fieldKey: TextFieldKey) {
    let rawValue = String(payload[fieldKey] || '');
    if (!rawValue.trim()) {
      setFieldChecks(current => ({...current, [fieldKey]: {valid: false, message: t('m.registerDeviceScreen.checkingOperatingSystemData')}}));
      try {
        const detected = await detectCurrentMobileDevice();
        setPayload(current => ({...current, ...detected}));
        rawValue = String(detected[fieldKey] || '');
        if (!rawValue && fieldKey === 'purchasedCapacity' && detected.totalStorageBytes) {
          const detectedGb = detected.totalStorageBytes / 1073741824;
          const advertisedSizes = [16, 32, 64, 128, 256, 512, 1024];
          rawValue = `${advertisedSizes.find(size => size >= detectedGb) || Math.round(detectedGb)} GB`;
        }
      } catch (error) {
        setFieldChecks(current => ({...current, [fieldKey]: {valid: false, message: error instanceof Error ? error.message : 'Auto-detect failed.'}}));
        return;
      }
    }

    if (!rawValue.trim()) {
      setFieldChecks(current => ({...current, [fieldKey]: {valid: false, message: t('m.registerDeviceScreen.thisProtectedValueIsNot')}}));
      return;
    }
    const result = checkManualValue(fieldKey, rawValue);
    setPayload(current => ({...current, [fieldKey]: result.value}));
    setFieldChecks(current => ({...current, [fieldKey]: result.check}));
  }

  function setOwnershipDocuments(documents: OwnershipDocumentDraft[]) {
    const uriFor = (type: OwnershipDocumentDraft['type']) => documents.find(item => item.type === type)?.uri || '';
    setPayload(current => {
      const initialIdentifier = current.imei || current.imei2 || current.serialNumber;
      const synchronizedDocuments = documents.map(document => ({
        ...document,
        metadata: {
          ...document.metadata,
          deviceIdentifier: document.metadata.deviceIdentifier.trim() || initialIdentifier,
        },
      }));
      return {
        ...current,
        deviceBoxPhotoUrl: uriFor('DEVICE_BOX'),
        devicePhotoUrl: uriFor('DEVICE_PHOTO'),
        invoiceUrl: uriFor('INVOICE'),
        ownershipDocuments: synchronizedDocuments,
        receiptUrl: uriFor('PURCHASE_RECEIPT'),
        warrantyCardUrl: uriFor('WARRANTY_CARD'),
      };
    });
  }

  function reviewRegistration() {
    const initialIdentifier = payload.imei || payload.imei2 || payload.serialNumber;
    const normalizedDocuments = payload.ownershipDocuments.map(document => ({
      ...document,
      metadata: {
        ...document.metadata,
        deviceIdentifier: document.metadata.deviceIdentifier.trim() || initialIdentifier,
        purchaseDate: normalizePurchaseDate(document.metadata.purchaseDate),
      },
    }));
    const validationError = validateOwnershipDocuments(normalizedDocuments);
    if (validationError) {
      setMessage(validationError);
      Alert.alert(t('m.registerDeviceScreen.reviewRequired'), validationError);
      return;
    }
    setOwnershipDocuments(normalizedDocuments);
    setMessage('');
    setStep('review');
  }

  async function runDetection() {
    setLoading(true);
    setMessage('');
    try {
      const detected = await detectCurrentMobileDevice();
      setPayload(current => ({...current, ...detected}));
      setMessage(`${currentMobilePlatform() === 'ios' ? 'iOS' : 'Android'} device detected successfully.`);
    } catch (error) {
      Alert.alert(t('m.registerDeviceScreen.deviceDetectionFailed'), error instanceof Error ? error.message : t('m.createAccountScreen.pleaseTryAgain'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void runDetection(); }, []);

  async function save(draft: boolean) {
    if (!token) {
      const error = t('m.registerDeviceScreen.signInIsRequiredBefore');
      setMessage(error);
      Alert.alert(t('m.registerDeviceScreen.registrationUnavailable'), error);
      return;
    }
    if (!draft && !hasOwnershipProof(payload)) {
      const error = t('m.registerDeviceScreen.addOwnershipProofOrChoose');
      setMessage(error);
      Alert.alert(t('m.registerDeviceScreen.ownershipProofRequired'), error);
      return;
    }

    setStep('submitting');
    setMessage('');
    try {
      // The explicitly labelled submit action is an ownership declaration, never a verification shortcut.
      const result = await registerDevice(token, {...payload, ownershipConfirmed: true});
      // The command agent, hardware-key enrollment and signed requests all read "this phone's device id" from this store. Registration is the
      // moment that id becomes known; it used to be written only by the Backup screens, so a freshly registered phone had no id (or kept a stale
      // one from an earlier account or backend, and then polled and signed for a device that does not exist).
      if (result?.id) await rememberCurrentDeviceId(result.id).catch(() => undefined);
      setRegistered(result);
      setLocationNote('');
      if (recordLocation && result?.id) {
        const outcome = await recordRegistrationLocation(result.id, 'AUTO_DETECT');
        setLocationNote(outcome.message);
      }
      setStep('complete');
    } catch (error) {
      setStep('review');
      const errorMessage = error instanceof Error ? error.message : t('m.registerDeviceScreen.unableToRegisterDevice');
      setMessage(errorMessage);
      Alert.alert(t('m.registerDeviceScreen.registrationNotSubmitted'), errorMessage);
    }
  }

  function reset() {
    setPayload(createDefaultDevicePayload());
    setRegistered(null);
    setStep('detect');
    void runDetection();
  }

  const content = (
    <>
      {step === 'detect' ? (
        <View style={styles.logoWrap}>
          <Image
            accessibilityLabel={t('m.registerDeviceScreen.isavecloudSecureTrustedRecovered')}
            resizeMode="contain"
            source={require('../../../assets/branding/isavecloud-logo.png')}
            style={styles.logo}
          />
        </View>
      ) : null}
      <Progress step={step} />
      {message ? <Text style={styles.message}>{tx(message)}</Text> : null}
      {step === 'detect' ? <DetectStep payload={payload} loading={loading} onContinue={() => setStep('manual')} onRetry={runDetection} /> : null}
      {step === 'manual' ? (
        <>
          <Heading eyebrow={t('m.registerDeviceScreen.restrictedIdentifiers')} title={t('m.registerDeviceScreen.enterOrAutoDetectDevice')} body={t('m.registerDeviceScreen.tapAutoDetectToRefresh')} />
          {manualFields.map(field => <IdentifierField key={field.fieldKey} {...field} check={fieldChecks[field.fieldKey]} value={String(payload[field.fieldKey] || '')} onChangeText={setField(field.fieldKey)} onAutoDetect={() => void autoCheckField(field.fieldKey)} />)}
          <ActionButton label={t('web.advanced.continue')} icon="arrow-forward" onPress={() => setStep('proof')} />
          <BackButton onPress={() => setStep('detect')} />
        </>
      ) : null}
      {step === 'proof' ? (
        <>
          <Heading eyebrow={t('m.registerDeviceScreen.ownershipProof')} title={t('m.registerDeviceScreen.addAndReviewDocuments')} body={t('m.registerDeviceScreen.chooseAReceiptInvoiceWarranty')} />
          <OwnershipProofStep documents={payload.ownershipDocuments} onChange={setOwnershipDocuments} token={token} />
          <ActionButton label={t('m.registerDeviceScreen.reviewRegistration')} icon="arrow-forward" onPress={reviewRegistration} />
          <BackButton onPress={() => setStep('manual')} />
        </>
      ) : null}
      {step === 'review' ? (
        <>
          <Heading eyebrow={t('web.devices.review')} title={t('m.registerDeviceScreen.submitOwnershipEvidence')} body={`This registration will be ${hasOwnershipProof(payload) ? 'placed under review' : 'saved pending ownership evidence'}. Uploads and identifiers do not verify ownership automatically.`} />
          <DetectedSummary payload={payload} />
          <CompletionRow label={t('m.registerDeviceScreen.ownershipDocuments')} value={`${payload.ownershipDocuments.length} attached`} />
          <Text style={styles.fineprint}>Submitting declares that you own this device or may register it. Ownership and protection stay unverified until their separate checks complete.</Text>
          <Pressable accessibilityRole="checkbox" accessibilityState={{checked: recordLocation}} onPress={() => setRecordLocation(value => !value)} style={styles.consentRow}>
            <Ionicons name={recordLocation ? 'checkbox' : 'square-outline'} size={20} color="#2563ff" />
            <Text style={[styles.fineprint, {flex: 1}]}>{REGISTRATION_CONSENT_TEXT}</Text>
          </Pressable>
          <ActionButton label="Declare ownership and submit for review" icon="shield-checkmark-outline" onPress={() => void save(false)} />
          {!hasOwnershipProof(payload) ? <ActionButton label="Declare ownership and save pending evidence" icon="save-outline" variant="outline" onPress={() => void save(true)} /> : null}
          <BackButton onPress={() => setStep('proof')} />
        </>
      ) : null}
      {step === 'submitting' ? <View style={styles.center}><ActivityIndicator size="large" color="#2563ff" /><Text style={styles.body}>{t('m.registerDeviceScreen.registeringDeviceSecurely')}</Text></View> : null}
      {step === 'complete' ? (
        <View style={styles.center}>
          <Ionicons name="checkmark-circle" size={48} color="#0ca75b" />
          <Text style={styles.title}>{t('m.registerDeviceScreen.deviceRegistrationComplete')}</Text>
          <CompletionRow label={t('web.caseOverview.deviceName')} value={registered?.name || payload.deviceName} />
          <CompletionRow label={t('m.registerDeviceScreen.isavecloudDeviceId')} value={registered?.uniqueDeviceId || 'Generated'} />
          <CompletionRow label={t('m.registerDeviceScreen.registrationStatus')} value={String(registered?.registrationStatus || 'PENDING_OWNERSHIP_VERIFICATION').replace(/_/g, ' ')} />
          <CompletionRow label={t('m.registerDeviceScreen.registeredDate')} value={registered?.registeredAt || new Date().toISOString()} />
          {locationNote ? <CompletionRow label="Registration location" value={locationNote} /> : null}
          {nfc !== 'no-module' && nfc !== 'no-hardware' && registered?.id ? (
            <>
              <ActionButton label="Write NFC tag for another phone" icon="radio-outline" variant="outline" onPress={() => void writeTag(registered.id)} />
              <ActionButton label="Scan an NFC tag" icon="scan-outline" variant="outline" onPress={() => void scanTag()} />
            </>
          ) : null}
          {nfc === 'no-hardware' && registered?.id ? <CompletionRow label="NFC" value={nfcStateMessage('no-hardware')} /> : null}
          <ActionButton label={t('web.advanced.continue')} icon="grid-outline" onPress={() => onRegistered?.(registered || undefined)} />
          <ActionButton label="Review this phone again" icon="add-circle-outline" variant="outline" onPress={reset} />
        </View>
      ) : null}
    </>
  );

  return scrollable ? (
    <ScrollView
      contentContainerStyle={[
        styles.stack,
        styles.scrollContent,
        {paddingTop: (Platform.OS === 'android' ? StatusBar.currentHeight ?? 24 : 0) + 14},
      ]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}>
      {content}
    </ScrollView>
  ) : <View style={styles.stack}>{content}</View>;
}

function DetectStep({loading, onContinue, onRetry, payload}: {loading: boolean; onContinue: () => void; onRetry: () => void; payload: DeviceRegistrationPayload}) {
  const {t} = useI18n();
  return <>{<Heading eyebrow={`${currentMobilePlatform() ?? Platform.OS} Auto Detect`} title={loading ? t('m.registerDeviceScreen.detectingThisDevice') : t('m.registerDeviceScreen.reviewDetectedDetails')} body={t('m.registerDeviceScreen.onlyInformationPermittedByThe')} />}{loading ? <ActivityIndicator size="large" color="#2563ff" /> : <DetectedSummary compact payload={payload} />}<ActionButton label={t('web.advanced.continue')} icon="arrow-forward" disabled={loading} onPress={onContinue} />{!loading ? <ActionButton label={t('m.registerDeviceScreen.detectAgain')} icon="refresh-outline" variant="outline" onPress={onRetry} /> : null}</>;
}

function DetectedSummary({compact = false, payload}: {compact?: boolean; payload: DeviceRegistrationPayload}) {
  const {t, tx} = useI18n();
  const battery = payload.batteryLevel == null ? null : `${Math.round(payload.batteryLevel * 100)}%${payload.isCharging ? ' charging' : ''}`;
  const storage = payload.totalStorageBytes == null ? null : `${Math.round(payload.totalStorageBytes / 1073741824)} GB total / ${Math.round((payload.availableStorageBytes || 0) / 1073741824)} GB available`;
  const rows = compact
    ? [['Device Name', payload.deviceName], ['Manufacturer', payload.manufacturer], ['Model', payload.model], ['OS Version', payload.osVersion], ['App / Build', [payload.appVersion, payload.buildNumber].filter(Boolean).join(' / ')], ['Network', payload.networkType]]
    : [['Platform', payload.osFamily], ['Manufacturer', payload.manufacturer], ['Device Name', payload.deviceName], ['Model', payload.model], ['Model Identifier', payload.modelNumber], ['OS Version', payload.osVersion], ['API Level', payload.apiLevel?.toString()], ['Vendor Identifier', payload.vendorIdentifier], ['Application ID', payload.appIdentifier], ['App / Build', [payload.appVersion, payload.buildNumber].filter(Boolean).join(' / ')], [t('m.registerDeviceScreen.languageRegion'), [payload.language, payload.region].filter(Boolean).join(' / ')], ['Time Zone', payload.timeZone], ['Battery', battery], ['Storage', storage], ['Network', payload.networkType], ['Notifications', payload.notificationsEnabled ? 'Enabled' : 'Not enabled']];
  return <View style={styles.summary}>{rows.map(([label, value]) => <View key={label} style={styles.summaryRow}><Text style={styles.summaryLabel}>{tx(label)}</Text><Text selectable numberOfLines={2} style={styles.summaryValue}>{value || t('m.pushApprovalScreen.unavailable')}</Text></View>)}</View>;
}

function Heading({body, eyebrow, title}: {body: string; eyebrow: string; title: string}) {
  const {tx} = useI18n(); return <><Text style={styles.eyebrow}>{eyebrow}</Text><Text style={styles.title}>{tx(title)}</Text><Text style={styles.body}>{body}</Text></>; }
function IdentifierField({check, fieldKey: _fieldKey, keyboardType = 'default', label, onAutoDetect, onChangeText, placeholder, value}: ManualField & {check?: FieldCheck; onAutoDetect: () => void; onChangeText: (value: string) => void; value: string}) {
  const {t, tx} = useI18n(); return <View style={styles.field}><View style={styles.fieldHead}><Text style={styles.label}>{tx(label)}</Text><Pressable accessibilityRole="button" style={styles.scanButton} onPress={onAutoDetect}><Ionicons name="refresh-outline" size={15} color="#0f56ff" /><Text style={styles.scanText}>{t('m.registerDeviceScreen.autoDetect')}</Text></Pressable></View><TextInput keyboardType={keyboardType} onChangeText={onChangeText} placeholder={tx(placeholder)} placeholderTextColor="#8593a8" style={[styles.input, check && (check.valid ? styles.inputValid : styles.inputInvalid)]} value={value} />{check ? <Text style={[styles.fieldCheck, check.valid ? styles.fieldCheckValid : styles.fieldCheckInvalid]}>{check.valid ? '✓ ' : ''}{tx(check.message)}</Text> : null}{_fieldKey === 'imei' || _fieldKey === 'imei2' ? <Pressable accessibilityRole="button" onPress={() => void Linking.openURL('tel:*%2306%23').catch(() => undefined)} style={{paddingVertical: 4}}><Text style={styles.scanText}>Dial *#06# to see the IMEI (open the dialer)</Text></Pressable> : null}{_fieldKey === 'serialNumber' ? <Text style={styles.fieldCheck}>Android does not let apps read this. Find it in Settings, About phone. You can also add it later from My Devices.</Text> : null}</View>; }
function CompletionRow({label, value}: {label: string; value: string}) {
  const {tx} = useI18n(); return <View style={styles.completionRow}><Text style={styles.summaryLabel}>{tx(label)}</Text><Text selectable style={styles.summaryValue}>{value}</Text></View>; }
function Progress({step}: {step: Step}) { const index = {detect: 0, manual: 1, proof: 2, review: 3, submitting: 4, complete: 5}[step]; return <View style={styles.progress}>{[0, 1, 2, 3, 4, 5].map(item => <View key={item} style={[styles.progressBar, item <= index && styles.progressActive]} />)}</View>; }
function ActionButton({disabled, icon, label, onPress, variant = 'primary'}: {disabled?: boolean; icon: React.ComponentProps<typeof Ionicons>['name']; label: string; onPress: () => void; variant?: 'primary' | 'outline'}) {
  const {tx} = useI18n(); return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={({pressed}) => [styles.button, variant === 'outline' && styles.buttonOutline, (pressed || disabled) && styles.disabled]}><Ionicons name={icon} size={19} color={variant === 'outline' ? '#0f56ff' : '#fff'} /><Text style={[styles.buttonText, variant === 'outline' && styles.buttonTextOutline]}>{tx(label)}</Text></Pressable>; }
function BackButton({onPress}: {onPress: () => void}) {
  const {t} = useI18n(); return <Pressable onPress={onPress} style={styles.back}><Ionicons name="chevron-back" size={18} color="#526887" /><Text style={styles.backText}>{t('web.advanced.back')}</Text></Pressable>; }

const styles = StyleSheet.create({
  stack: {gap: 8}, scrollContent: {paddingHorizontal: 16, paddingTop: 8, paddingBottom: 28}, logoWrap: {alignItems: 'center'}, logo: {width: 168, height: 56, borderRadius: 10}, center: {alignItems: 'center', gap: 6, paddingVertical: 6}, progress: {flexDirection: 'row', gap: 4}, progressBar: {flex: 1, height: 4, borderRadius: 3, backgroundColor: '#dce5f2'}, progressActive: {backgroundColor: '#2563ff'}, eyebrow: {color: '#0f56ff', fontSize: 11, fontWeight: '900', textTransform: 'uppercase'}, title: {color: '#061b46', fontSize: 19, fontWeight: '900'}, body: {color: '#526887', fontSize: 13, lineHeight: 18}, fineprint: {color: '#526887', fontSize: 12, lineHeight: 16}, consentRow: {flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingVertical: 2}, fieldHead: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'}, summary: {borderWidth: 1, borderColor: '#d2def1', borderRadius: 8, overflow: 'hidden'}, summaryRow: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, paddingVertical: 6, paddingHorizontal: 10, borderBottomWidth: 1, borderBottomColor: '#e6edf7'}, summaryLabel: {color: '#667995', fontSize: 10.5, fontWeight: '800', textTransform: 'uppercase'}, summaryValue: {flexShrink: 1, textAlign: 'right', color: '#102b55', fontSize: 13, fontWeight: '700'}, field: {gap: 3}, label: {color: '#243b62', fontSize: 12.5, fontWeight: '800'}, input: {borderColor: '#c9d8f0', borderRadius: 8, borderWidth: 1, color: '#071836', fontSize: 15, minHeight: 42, paddingHorizontal: 12, paddingVertical: 6}, inputValid: {borderColor: '#15945d', backgroundColor: '#f1fbf6'}, inputInvalid: {borderColor: '#c23b3b', backgroundColor: '#fff7f7'}, scanButton: {flexDirection: 'row', gap: 4, alignItems: 'center', paddingVertical: 2, paddingHorizontal: 4}, scanText: {color: '#0f56ff', fontSize: 12, fontWeight: '800'}, fieldCheck: {fontSize: 12, lineHeight: 17, fontWeight: '700'}, fieldCheckValid: {color: '#087a4b'}, fieldCheckInvalid: {color: '#b42318'}, proofRow: {borderWidth: 1, borderColor: '#d2def1', borderRadius: 8, padding: 12, flexDirection: 'row', alignItems: 'center'}, proofCopy: {flex: 1}, proofStatus: {color: '#718198', fontSize: 12, marginTop: 4}, pickButton: {flexDirection: 'row', alignItems: 'center', gap: 5, padding: 8}, checkboxRow: {flexDirection: 'row', alignItems: 'center', paddingVertical: 6}, checkbox: {width: 24, height: 24, borderRadius: 6, borderWidth: 1.5, borderColor: '#9dafc7', alignItems: 'center', justifyContent: 'center'}, checkboxActive: {backgroundColor: '#2563ff', borderColor: '#2563ff'}, checkboxText: {flex: 1, marginLeft: 10, color: '#243b62', fontSize: 14, fontWeight: '700'}, button: {alignSelf: 'stretch', minHeight: 44, borderRadius: 8, backgroundColor: '#2563ff', flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center'}, buttonOutline: {backgroundColor: '#fff', borderWidth: 1, borderColor: '#b8cae5'}, buttonText: {color: '#fff', fontSize: 14, fontWeight: '800'}, buttonTextOutline: {color: '#0f56ff'}, disabled: {opacity: 0.55}, back: {alignSelf: 'center', flexDirection: 'row', alignItems: 'center', padding: 4}, backText: {color: '#526887', fontWeight: '700'}, message: {color: '#0c5eb8', fontSize: 13, fontWeight: '700', lineHeight: 19}, completionRow: {alignSelf: 'stretch', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: '#e6edf7'},
});
