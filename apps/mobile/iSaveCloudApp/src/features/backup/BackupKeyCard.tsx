import React, {useEffect, useRef, useState} from 'react';
import {Alert, Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import {exportBackupKeyCode, exportWrappedBackupKeyCode, importBackupKeyCode} from './crypto.service';

/**
 * Backups are encrypted with a key that exists only on this phone; iSaveCloud's servers never see it. Without it a lost or reset phone cannot open its backups,
 * so the owner can save the key as a recovery code here and type it back in on a new phone.
 */
export default function BackupKeyCard(): React.JSX.Element {
  const [code, setCode] = useState<string | null>(null);
  const [entry, setEntry] = useState('');
  const [importing, setImporting] = useState(false);
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  async function show() {
    try { setCode(await exportBackupKeyCode()); } catch (error) { Alert.alert('Backup key', error instanceof Error ? error.message : 'The key could not be read.'); }
  }
  async function showProtected() {
    setBusy(true);
    try { setCode(await exportWrappedBackupKeyCode(pass)); setPass(''); } catch (error) { Alert.alert('Backup key', error instanceof Error ? error.message : 'The key could not be protected.'); } finally { setBusy(false); }
  }
  async function copy() {
    if (!code) return;
    await Clipboard.setStringAsync(code);
    Alert.alert('Copied', 'Paste it into a password manager now. The clipboard is cleared in 60 seconds.');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void Clipboard.getStringAsync().then(current => (current === code ? Clipboard.setStringAsync('') : undefined)).catch(() => undefined); }, 60000);
  }
  function restore() {
    Alert.alert('Replace this phone\'s backup key?', 'Backups made earlier with this phone\'s own key can no longer be opened here afterwards. Only continue on a new phone.', [
      {text: 'Cancel', style: 'cancel'},
      {text: 'Replace', style: 'destructive', onPress: () => { setImporting(true); importBackupKeyCode(entry, pass || undefined).then(() => { setEntry(''); setPass(''); Alert.alert('Done', 'The backup key was restored on this phone.'); }).catch(error => Alert.alert('Backup key', error instanceof Error ? error.message : 'Could not restore the key.')).finally(() => setImporting(false)); }},
    ]);
  }

  return (
    <View style={styles.card}>
      <Text style={styles.title}>Backup key</Text>
      <Text style={styles.body}>Your backups are locked with a key that only this phone has. Save it somewhere safe: if you lose or reset this phone without it, the backups cannot be opened by anyone, including us.</Text>
      {code ? (
        <>
          <Text selectable style={styles.code}>{code}</Text>
          <View style={styles.row}>
            <Pressable accessibilityRole="button" onPress={() => void copy()} style={styles.button}><Text style={styles.buttonText}>Copy</Text></Pressable>
            <Pressable accessibilityRole="button" onPress={() => setCode(null)} style={styles.button}><Text style={styles.buttonText}>Hide</Text></Pressable>
          </View>
        </>
      ) : (
        <>
          <Text style={styles.label}>Protect it with a passphrase (recommended)</Text>
          <TextInput autoCapitalize="none" autoCorrect={false} onChangeText={setPass} placeholder="Passphrase, 10+ characters" secureTextEntry style={styles.input} value={pass} />
          <Pressable accessibilityRole="button" disabled={pass.length < 10 || busy} onPress={() => void showProtected()} style={[styles.button, (pass.length < 10 || busy) && {opacity: 0.5}]}><Text style={styles.buttonText}>{busy ? 'Working…' : 'Show protected backup key'}</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={() => void show()}><Text style={styles.link}>Show the plain key instead</Text></Pressable>
        </>
      )}
      <Text style={styles.label}>On a new phone: enter your saved key</Text>
      <TextInput autoCapitalize="none" autoCorrect={false} onChangeText={setEntry} placeholder="ISCKEY1-… or ISCKEY2-…" style={styles.input} value={entry} />
      {/^ISCKEY2-/i.test(entry.trim()) ? <TextInput autoCapitalize="none" autoCorrect={false} onChangeText={setPass} placeholder="Your passphrase" secureTextEntry style={styles.input} value={pass} /> : null}
      <Pressable accessibilityRole="button" disabled={!entry.trim() || importing} onPress={restore} style={[styles.button, (!entry.trim() || importing) && {opacity: 0.5}]}><Text style={styles.buttonText}>Restore key on this phone</Text></Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {backgroundColor: '#fff', borderRadius: 14, padding: 16, gap: 10, borderWidth: 1, borderColor: '#E5E7EB'},
  title: {fontSize: 16, fontWeight: '700', color: '#111827'},
  body: {fontSize: 13, color: '#4B5563', lineHeight: 18},
  link: {fontSize: 12, color: '#2563EB', textDecorationLine: 'underline'},
  label: {fontSize: 13, fontWeight: '600', color: '#111827', marginTop: 6},
  code: {fontFamily: 'monospace', fontSize: 13, color: '#111827', backgroundColor: '#F3F4F6', padding: 10, borderRadius: 8},
  row: {flexDirection: 'row', gap: 8},
  input: {borderWidth: 1, borderColor: '#D1D5DB', borderRadius: 8, padding: 10, fontSize: 13},
  button: {backgroundColor: '#2563EB', borderRadius: 10, paddingVertical: 10, paddingHorizontal: 14, alignSelf: 'flex-start'},
  buttonText: {color: '#fff', fontWeight: '600', fontSize: 13},
});
