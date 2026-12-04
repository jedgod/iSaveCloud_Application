import React, {useCallback, useEffect, useState} from 'react';
import {ActivityIndicator, Alert, Image, Modal, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import {Ionicons} from '@expo/vector-icons';
import {deleteDevicePhoto, listDevicePhotos, loadDevicePhoto, photoErrorMessage, uploadDevicePhoto, type DevicePhoto} from '../../services/devicePhotos.service';
import {sessionGuard} from '../../security/sessionGuard';
import {tokenVault} from '../../security/tokenVault';
import {useStepUp} from '../auth/useStepUp';
import {StepUpPasswordModal} from '../auth/components/StepUpPasswordModal';

export const PHOTO_CONSENT_TEXT =
  'Add a photo of this device? A sanitized copy (location and camera details removed) is kept with the device until you delete it or remove the device. It is your own photo, not proof of ownership, and is never shown to another account.';

/**
 * Owner photos for one device: take or choose a photo, see the copies the server kept, delete one. Uploading and deleting ask for a recent sign-in
 * (the same step-up as other sensitive actions). Copies are held in memory only and dropped when this closes.
 */
export default function DevicePhotosModal({visible, deviceId, deviceName, token, onClose}: {visible: boolean; deviceId: string; deviceName: string; token?: string; onClose: () => void}) {
  const [photos, setPhotos] = useState<DevicePhoto[]>([]);
  const [uris, setUris] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [consent, setConsent] = useState(false);
  const [sessionToken, setSessionToken] = useState(token || '');
  useEffect(() => { if (visible && !token) void tokenVault.load().then(session => setSessionToken(session?.accessToken || '')).catch(() => undefined); }, [visible, token]);
  const {runWithStepUp, stepUpModalProps} = useStepUp(token || sessionToken);

  const load = useCallback(async () => {
    setBusy(true); setMessage('');
    try {
      const rows = await listDevicePhotos(deviceId);
      setPhotos(rows);
      const entries = await Promise.all(rows.map(async row => [row.id, await loadDevicePhoto(deviceId, row.id).catch(() => null)] as const));
      setUris(Object.fromEntries(entries.filter(([, uri]) => uri) as Array<[string, string]>));
    } catch (error) { setMessage(photoErrorMessage(error)); } finally { setBusy(false); }
  }, [deviceId]);

  useEffect(() => {
    if (visible) void load();
    else { setUris({}); setPhotos([]); setMessage(''); setConsent(false); } // nothing outlives the screen
  }, [visible, load]);

  async function pick(source: 'camera' | 'library') {
    if (!consent) { setMessage('Tick the box to agree before adding a photo.'); return; }
    sessionGuard.beginExternalActivity();
    try {
      const permission = source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) { Alert.alert(source === 'camera' ? 'Camera permission needed' : 'Photo permission needed', 'Allow access in Settings to add a photo.'); return; }
      const options = {mediaTypes: ['images'] as ImagePicker.MediaType[], quality: 0.7, base64: true};
      const result = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
      const base64 = result.canceled ? undefined : result.assets[0]?.base64;
      if (!base64) return;
      setBusy(true); setMessage('');
      await runWithStepUp(() => uploadDevicePhoto(deviceId, base64));
      await load();
    } catch (error) { setMessage(photoErrorMessage(error)); } finally { sessionGuard.endExternalActivity(); setBusy(false); }
  }

  function confirmDelete(photo: DevicePhoto) {
    Alert.alert('Delete this photo?', 'The copy kept for this device is removed.', [
      {text: 'Cancel', style: 'cancel'},
      {text: 'Delete', style: 'destructive', onPress: () => { void (async () => {
        setBusy(true); setMessage('');
        try { await runWithStepUp(() => deleteDevicePhoto(deviceId, photo.id)); await load(); }
        catch (error) { setMessage(photoErrorMessage(error)); } finally { setBusy(false); }
      })(); }},
    ]);
  }

  return (
    <Modal animationType="slide" transparent visible={visible} onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title} numberOfLines={1}>Photos · {deviceName}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close photos" onPress={onClose} hitSlop={10}><Ionicons name="close" size={22} color="#e6eefc" /></Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.body}>
            <Pressable accessibilityRole="checkbox" accessibilityState={{checked: consent}} onPress={() => setConsent(value => !value)} style={styles.consentRow}>
              <Ionicons name={consent ? 'checkbox' : 'square-outline'} size={22} color="#4f8bff" />
              <Text style={styles.consentText}>{PHOTO_CONSENT_TEXT}</Text>
            </Pressable>
            <View style={styles.buttons}>
              <Pressable accessibilityRole="button" disabled={busy} onPress={() => void pick('camera')} style={[styles.button, busy && styles.disabled]}><Ionicons name="camera-outline" size={16} color="#fff" /><Text style={styles.buttonText}>Take photo</Text></Pressable>
              <Pressable accessibilityRole="button" disabled={busy} onPress={() => void pick('library')} style={[styles.button, busy && styles.disabled]}><Ionicons name="images-outline" size={16} color="#fff" /><Text style={styles.buttonText}>Choose photo</Text></Pressable>
            </View>
            {message ? <Text accessibilityRole="alert" style={styles.message}>{message}</Text> : null}
            {busy ? <ActivityIndicator color="#4f8bff" style={{marginVertical: 8}} /> : null}
            <View style={styles.grid}>
              {photos.map(photo => (
                <View key={photo.id} style={styles.tile}>
                  {uris[photo.id] ? <Image accessibilityLabel="Owner-submitted device photo" source={{uri: uris[photo.id]}} style={styles.thumb} resizeMode="cover" /> : <View style={[styles.thumb, styles.thumbEmpty]} />}
                  <Pressable accessibilityRole="button" accessibilityLabel="Delete photo" onPress={() => confirmDelete(photo)} style={styles.delete}><Ionicons name="trash-outline" size={15} color="#ffb4b4" /></Pressable>
                </View>
              ))}
            </View>
            {!busy && photos.length === 0 ? <Text style={styles.hint}>No photos yet.</Text> : null}
          </ScrollView>
        </View>
      </View>
      <StepUpPasswordModal {...stepUpModalProps} />
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {flex: 1, backgroundColor: 'rgba(3,10,22,0.7)', justifyContent: 'flex-end'},
  sheet: {backgroundColor: '#0b1a2d', borderTopLeftRadius: 18, borderTopRightRadius: 18, maxHeight: '86%', paddingBottom: 12},
  header: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12, borderBottomColor: '#1b3350', borderBottomWidth: 1},
  title: {color: '#fff', fontSize: 16, fontWeight: '800', flex: 1, marginRight: 12},
  body: {padding: 14, gap: 10},
  consentRow: {flexDirection: 'row', alignItems: 'flex-start', gap: 8},
  consentText: {color: '#b9c9e2', fontSize: 12, lineHeight: 17, flex: 1},
  buttons: {flexDirection: 'row', gap: 8},
  button: {flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#2563ff', paddingVertical: 9, paddingHorizontal: 12, borderRadius: 10},
  buttonText: {color: '#fff', fontWeight: '700', fontSize: 13},
  disabled: {opacity: 0.5},
  message: {color: '#ffd9a8', fontSize: 12.5, lineHeight: 17},
  grid: {flexDirection: 'row', flexWrap: 'wrap', gap: 8},
  tile: {width: 96, height: 96, borderRadius: 10, overflow: 'hidden', backgroundColor: '#10243c'},
  thumb: {width: 96, height: 96},
  thumbEmpty: {backgroundColor: '#152c47'},
  delete: {position: 'absolute', right: 4, top: 4, backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 10, padding: 5},
  hint: {color: '#8aa0c0', fontSize: 12},
});
