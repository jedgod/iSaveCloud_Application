import {Ionicons} from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import {Directory, File, Paths} from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import React, {useState} from 'react';
import {ActivityIndicator, Alert, Pressable, StyleSheet, Text, TextInput, View} from 'react-native';

import {
  createReceiptMetadata,
  DOCUMENT_LABELS,
  type OwnershipDocumentDraft,
  type OwnershipDocumentSource,
  type OwnershipDocumentType,
  type ReceiptMetadata,
} from './receipt.types';
import {normalizePurchaseDate, validateOwnershipFile} from './receipt.validation';
import {extractOwnershipDocument} from './ownershipDocument.service';
import {sessionGuard} from '../../security/sessionGuard';
import {useI18n} from '../../i18n/I18nProvider';

const documentTypes = Object.keys(DOCUMENT_LABELS) as OwnershipDocumentType[];

export default function OwnershipProofStep({
  documents,
  onChange,
  token,
}: {
  documents: OwnershipDocumentDraft[];
  onChange: (documents: OwnershipDocumentDraft[]) => void;
  token?: string;
}): React.JSX.Element {
  const {t} = useI18n();
  const [selectedType, setSelectedType] = useState<OwnershipDocumentType>('PURCHASE_RECEIPT');
  const [extracting, setExtracting] = useState(false);

  function replaceDocument(document: OwnershipDocumentDraft) {
    onChange([...documents.filter(item => item.type !== document.type), document]);
  }

  async function selectFile(source: OwnershipDocumentSource) {
    let selected:
      | {fileName?: string | null; mimeType?: string | null; sizeBytes?: number; uri: string}
      | undefined;

    sessionGuard.beginExternalActivity();
    try {
      if (source === 'CAMERA') {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) {
          Alert.alert(t('m.ownershipProofStep.cameraPermissionRequired'), t('m.ownershipProofStep.allowCameraAccessToPhotograph'));
          return;
        }
        const result = await ImagePicker.launchCameraAsync({mediaTypes: ['images'], quality: 0.9});
        const asset = result.canceled ? undefined : result.assets[0];
        if (asset) selected = {fileName: asset.fileName, mimeType: asset.mimeType, sizeBytes: asset.fileSize, uri: asset.uri};
      } else if (source === 'PHOTOS') {
        const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!permission.granted) {
          Alert.alert(t('m.ownershipProofStep.photoPermissionRequired'), t('m.ownershipProofStep.allowPhotoAccessToChoose'));
          return;
        }
        const result = await ImagePicker.launchImageLibraryAsync({mediaTypes: ['images'], quality: 0.9});
        const asset = result.canceled ? undefined : result.assets[0];
        if (asset) selected = {fileName: asset.fileName, mimeType: asset.mimeType, sizeBytes: asset.fileSize, uri: asset.uri};
      } else {
        const result = await DocumentPicker.getDocumentAsync({
          copyToCacheDirectory: true,
          type: ['application/pdf', 'image/*'],
        });
        const asset = result.canceled ? undefined : result.assets[0];
        if (asset) selected = {fileName: asset.name, mimeType: asset.mimeType, sizeBytes: asset.size, uri: asset.uri};
      }
    } finally {
      sessionGuard.endExternalActivity();
    }

    if (!selected) return;
    const mimeType = selected.mimeType || inferMimeType(selected.fileName || selected.uri);
    const fileError = validateOwnershipFile({mimeType, sizeBytes: selected.sizeBytes});
    if (fileError) {
      Alert.alert(t('m.ownershipProofStep.unsupportedDocument'), fileError);
      return;
    }

    try {
      selected = {...selected, uri: await persistOwnershipFile(selected.uri, selected.fileName, mimeType)};
    } catch {
      Alert.alert(t('m.ownershipProofStep.unableToSaveDocument'), t('m.ownershipProofStep.theSelectedFileCouldNot'));
      return;
    }

    const existing = documents.find(item => item.type === selectedType);
    let document: OwnershipDocumentDraft = {
      extractionStatus: 'NOT_STARTED',
      fileName: selected.fileName || `${selectedType.toLowerCase()}.${mimeType === 'application/pdf' ? 'pdf' : 'jpg'}`,
      metadata: existing?.metadata || createReceiptMetadata(),
      mimeType,
      sizeBytes: selected.sizeBytes,
      source,
      type: selectedType,
      uri: selected.uri,
      verificationStatus: 'UPLOADED',
    };
    replaceDocument(document);

    await extractDocument(document);
  }

  async function extractDocument(document: OwnershipDocumentDraft) {
    if (!token) {
      replaceDocument({...document, extractionStatus: 'FAILED'});
      return;
    }
    setExtracting(true);
    document = {...document, extractionStatus: 'PROCESSING', verificationStatus: 'PROCESSING'};
    replaceDocument(document);
    try {
      const extracted = await extractOwnershipDocument(token, document);
      document = {
        ...document,
        extractionStatus: extracted.extractionStatus,
        metadata: {
          ...document.metadata,
          ...extracted.suggestedMetadata,
          purchaseDate: normalizePurchaseDate(extracted.suggestedMetadata.purchaseDate || document.metadata.purchaseDate),
        },
        verificationStatus: 'PENDING_REVIEW',
      };
      replaceDocument(document);
    } catch (error) {
      replaceDocument({...document, extractionStatus: 'FAILED', verificationStatus: 'PENDING_REVIEW'});
      Alert.alert(t('m.ownershipProofStep.reviewDocumentManually'), error instanceof Error ? error.message : t('m.ownershipProofStep.automaticExtractionIsUnavailable'));
    } finally {
      setExtracting(false);
    }
  }

  return (
    <View style={styles.stack}>
      <Text style={styles.label}>{t('m.ownershipProofStep.documentType')}</Text>
      <View style={styles.segmented}>
        {documentTypes.map(type => (
          <Pressable
            key={type}
            onPress={() => setSelectedType(type)}
            style={[styles.segment, selectedType === type && styles.segmentActive]}>
            <Text style={[styles.segmentText, selectedType === type && styles.segmentTextActive]}>
              {DOCUMENT_LABELS[type]}
            </Text>
          </Pressable>
        ))}
      </View>

      <Text style={styles.label}>{t('m.ownershipProofStep.addFrom')}</Text>
      <View style={styles.sourceRow}>
        <SourceButton disabled={extracting} icon="camera-outline" label={t('m.ownershipProofStep.camera')} onPress={() => void selectFile('CAMERA')} />
        <SourceButton disabled={extracting} icon="images-outline" label={t('m.ownershipProofStep.photos')} onPress={() => void selectFile('PHOTOS')} />
        <SourceButton disabled={extracting} icon="document-outline" label={t('web.backendControls.files')} onPress={() => void selectFile('FILES')} />
      </View>
      {extracting ? <View style={styles.extracting}><ActivityIndicator color="#0f56ff" size="small" /><Text style={styles.extractingText}>{t('m.ownershipProofStep.extractingSuggestedFields')}</Text></View> : null}

      {documents.length === 0 ? <Text style={styles.empty}>{t('m.ownershipProofStep.noOwnershipDocumentsSelected')}</Text> : null}
      {documents.map(document => (
        <DocumentEditor
          document={document}
          key={document.type}
          onChange={replaceDocument}
          onRemove={() => onChange(documents.filter(item => item.type !== document.type))}
          onRetry={() => void extractDocument(document)}
          retryDisabled={extracting}
        />
      ))}
    </View>
  );
}

function DocumentEditor({
  document,
  onChange,
  onRemove,
  onRetry,
  retryDisabled,
}: {
  document: OwnershipDocumentDraft;
  onChange: (document: OwnershipDocumentDraft) => void;
  onRemove: () => void;
  onRetry: () => void;
  retryDisabled: boolean;
}) {
  const {t} = useI18n();
  function setMetadata(key: keyof ReceiptMetadata, value: string) {
    onChange({...document, metadata: {...document.metadata, [key]: value}});
  }
  const receiptFields = document.type === 'PURCHASE_RECEIPT' || document.type === 'INVOICE';

  return (
    <View style={styles.documentCard}>
      <View style={styles.documentHeader}>
        <View style={styles.fileCopy}>
          <Text style={styles.documentTitle}>{DOCUMENT_LABELS[document.type]}</Text>
          <Text numberOfLines={1} style={styles.fileName}>{document.fileName}</Text>
          <Text style={styles.fileMeta}>{document.source}{document.sizeBytes ? ` · ${(document.sizeBytes / 1048576).toFixed(1)} MB` : ''}</Text>
          <Text style={styles.reviewStatus}>{documentStatusText(document)}</Text>
        </View>
        <Pressable accessibilityLabel={`Remove ${DOCUMENT_LABELS[document.type]}`} onPress={onRemove} style={styles.removeButton}>
          <Ionicons color="#b3261e" name="trash-outline" size={19} />
        </Pressable>
      </View>

      {document.extractionStatus === 'FAILED' ? (
        <Pressable disabled={retryDisabled} onPress={onRetry} style={({pressed}) => [styles.retryButton, (pressed || retryDisabled) && styles.pressed]}>
          <Ionicons color="#0f56ff" name="refresh-outline" size={17} />
          <Text style={styles.retryText}>{t('m.ownershipProofStep.retryExtraction')}</Text>
        </Pressable>
      ) : null}

      {receiptFields ? (
        <>
          <MetadataInput label={t('m.ownershipProofStep.merchantSeller')} onChangeText={value => setMetadata('merchantName', value)} value={document.metadata.merchantName} />
          <View style={styles.fieldRow}>
            <View style={styles.flexField}><MetadataInput label={t('m.ownershipProofStep.purchaseDate')} placeholder={t('m.ownershipProofStep.yyyyMmDd')} onChangeText={value => setMetadata('purchaseDate', value)} value={document.metadata.purchaseDate} /></View>
            <View style={styles.amountField}><MetadataInput keyboardType="decimal-pad" label={t('web.backup.total')} onChangeText={value => setMetadata('totalAmount', value)} value={document.metadata.totalAmount} /></View>
          </View>
          <View style={styles.fieldRow}>
            <View style={styles.currencyField}><MetadataInput label={t('m.ownershipProofStep.currency')} onChangeText={value => setMetadata('currency', value.toUpperCase())} value={document.metadata.currency} /></View>
            <View style={styles.flexField}><MetadataInput label={t('m.ownershipProofStep.invoiceOrderNumber')} onChangeText={value => setMetadata('invoiceNumber', value)} value={document.metadata.invoiceNumber} /></View>
          </View>
          <MetadataInput label={t('m.ownershipProofStep.purchaserName')} onChangeText={value => setMetadata('purchaserName', value)} value={document.metadata.purchaserName} />
        </>
      ) : null}
      <MetadataInput label={t('m.ownershipProofStep.serialImeiShown')} onChangeText={value => setMetadata('deviceIdentifier', value)} value={document.metadata.deviceIdentifier} />
    </View>
  );
}

function MetadataInput({keyboardType = 'default', label, onChangeText, placeholder, value}: {keyboardType?: 'default' | 'decimal-pad'; label: string; onChangeText: (value: string) => void; placeholder?: string; value: string}) {
  return <View style={styles.inputGroup}><Text style={styles.inputLabel}>{label}</Text><TextInput keyboardType={keyboardType} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor="#8593a8" style={styles.input} value={value} /></View>;
}

function SourceButton({disabled, icon, label, onPress}: {disabled?: boolean; icon: React.ComponentProps<typeof Ionicons>['name']; label: string; onPress: () => void}) {
  return <Pressable disabled={disabled} onPress={onPress} style={({pressed}) => [styles.sourceButton, (pressed || disabled) && styles.pressed]}><Ionicons color="#0f56ff" name={icon} size={21} /><Text style={styles.sourceText}>{label}</Text></Pressable>;
}

function inferMimeType(fileName: string) {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.heic') || lower.endsWith('.heif')) return 'image/heic';
  return 'image/jpeg';
}

async function persistOwnershipFile(uri: string, fileName: string | null | undefined, mimeType: string) {
  const directory = new Directory(Paths.document, 'ownership-proofs');
  directory.create({idempotent: true, intermediates: true});
  const extension = extensionFor(fileName || uri, mimeType);
  const safeBaseName = (fileName || 'ownership-document')
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'ownership-document';
  const destination = new File(directory, `${Date.now()}-${safeBaseName}.${extension}`);
  await new File(uri).copy(destination);
  return destination.uri;
}

function extensionFor(value: string, mimeType: string) {
  const match = value.match(/\.([a-zA-Z0-9]{2,5})(?:\?|$)/);
  if (match?.[1]) return match[1].toLowerCase();
  if (mimeType === 'application/pdf') return 'pdf';
  if (mimeType === 'image/png') return 'png';
  if (mimeType === 'image/webp') return 'webp';
  if (mimeType === 'image/heic' || mimeType === 'image/heif') return 'heic';
  return 'jpg';
}

function documentStatusText(document: OwnershipDocumentDraft) {
  if (document.extractionStatus === 'PROCESSING') return 'Extracting suggested fields';
  if (document.extractionStatus === 'EXTRACTED') return 'Suggested fields extracted · Ownership review pending';
  if (document.extractionStatus === 'FAILED') return 'Automatic extraction unavailable · Manual review required';
  return 'Uploaded · Processing not started';
}

const styles = StyleSheet.create({
  amountField: {flex: 0.8},
  currencyField: {flex: 0.55},
  documentCard: {borderColor: '#d2def1', borderRadius: 8, borderWidth: 1, gap: 11, padding: 12},
  documentHeader: {alignItems: 'center', flexDirection: 'row'},
  documentTitle: {color: '#102b55', fontSize: 15, fontWeight: '900'},
  empty: {color: '#718198', fontSize: 13, paddingVertical: 10},
  extracting: {alignItems: 'center', flexDirection: 'row', gap: 8},
  extractingText: {color: '#526887', fontSize: 12, fontWeight: '700'},
  fieldRow: {flexDirection: 'row', gap: 10},
  fileCopy: {flex: 1},
  fileMeta: {color: '#718198', fontSize: 11, marginTop: 3},
  fileName: {color: '#526887', fontSize: 12, marginTop: 3},
  flexField: {flex: 1},
  input: {borderColor: '#c9d8f0', borderRadius: 8, borderWidth: 1, color: '#071836', minHeight: 44, paddingHorizontal: 10},
  inputGroup: {gap: 5},
  inputLabel: {color: '#526887', fontSize: 11, fontWeight: '800', textTransform: 'uppercase'},
  label: {color: '#243b62', fontSize: 13, fontWeight: '800'},
  pressed: {opacity: 0.65},
  removeButton: {padding: 9},
  retryButton: {alignItems: 'center', alignSelf: 'flex-start', borderColor: '#9bb9eb', borderRadius: 8, borderWidth: 1, flexDirection: 'row', gap: 6, minHeight: 38, paddingHorizontal: 12},
  retryText: {color: '#0f56ff', fontSize: 12, fontWeight: '800'},
  reviewStatus: {color: '#8a5400', fontSize: 11, fontWeight: '800', marginTop: 5},
  segment: {alignItems: 'center', flex: 1, justifyContent: 'center', minHeight: 39, paddingHorizontal: 4},
  segmentActive: {backgroundColor: '#0f56ff'},
  segmented: {borderColor: '#b9c9e2', borderRadius: 8, borderWidth: 1, flexDirection: 'row', overflow: 'hidden'},
  segmentText: {color: '#526887', fontSize: 11, fontWeight: '800', textAlign: 'center'},
  segmentTextActive: {color: '#fff'},
  sourceButton: {alignItems: 'center', borderColor: '#c9d8f0', borderRadius: 8, borderWidth: 1, flex: 1, gap: 5, justifyContent: 'center', minHeight: 66},
  sourceRow: {flexDirection: 'row', gap: 9},
  sourceText: {color: '#0f56ff', fontSize: 12, fontWeight: '800'},
  stack: {gap: 12},
});
