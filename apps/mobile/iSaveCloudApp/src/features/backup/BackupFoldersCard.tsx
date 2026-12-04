import React, {useCallback, useEffect, useState} from 'react';
import {ActivityIndicator, Pressable, StyleSheet, Switch, Text, View} from 'react-native';
import {Ionicons} from '@expo/vector-icons';
import {addSourceFolder, listSources, MAX_SOURCES, removeSource, type BackupSource} from './backupSources';
import {getCategories, setCategory, type BackupCategories, type CategoryName} from './phoneData';

/**
 * "Folders to back up": the folders the owner lets iSaveCloud read. A backup asked for from the desktop (or started here) backs up only these, encrypted on the phone first.
 * Android shows its own folder picker; access is granted per folder and can be taken away here or in the phone's settings.
 */
export default function BackupFoldersCard({onChanged}: {onChanged?: (count: number) => void}): React.JSX.Element {
  const [sources, setSources] = useState<BackupSource[] | null>(null);
  const [categories, setCategories] = useState<BackupCategories>({photos: false, contacts: false});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    const next = await listSources();
    const picked = await getCategories();
    setSources(next);
    setCategories(picked);
    onChanged?.(next.length + (picked.photos ? 1 : 0) + (picked.contacts ? 1 : 0));
  }, [onChanged]);
  useEffect(() => { void load(); }, [load]);

  async function add() {
    setBusy(true); setMessage('');
    try {
      const added = await addSourceFolder();
      if (added) setMessage(`Added “${added.name}”.`);
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The folder could not be added.');
    } finally { setBusy(false); }
  }
  async function toggle(name: CategoryName, value: boolean) {
    setBusy(true); setMessage('');
    try {
      const result = await setCategory(name, value);
      if (result.message) setMessage(result.message);
      await load();
    } finally { setBusy(false); }
  }
  async function remove(source: BackupSource) {
    setBusy(true); setMessage('');
    try { await removeSource(source.uri); setMessage(`Stopped backing up “${source.name}”.`); await load(); }
    finally { setBusy(false); }
  }

  return (
    <View style={styles.card} accessibilityLabel="Folders to back up">
      <View style={styles.head}>
        <Ionicons name="folder-open-outline" size={17} color="#5ea0ff" />
        <Text style={styles.title}>What to back up</Text>
      </View>
      <Text style={styles.hint}>
        Choose what iSaveCloud may back up. Everything is encrypted on this phone before it leaves it. A backup asked for from the desktop, or scheduled, uses only what is chosen here.
      </Text>
      <View style={styles.row}>
        <Ionicons name="images" size={16} color="#9db0c8" />
        <View style={styles.switchCopy}><Text style={styles.name}>Photos &amp; videos</Text><Text style={styles.sub}>Your whole camera roll, newest first</Text></View>
        <Switch value={categories.photos} disabled={busy} onValueChange={value => void toggle('photos', value)} accessibilityLabel="Back up photos and videos" />
      </View>
      <View style={styles.row}>
        <Ionicons name="people" size={16} color="#9db0c8" />
        <View style={styles.switchCopy}><Text style={styles.name}>Contacts</Text><Text style={styles.sub}>Saved as a standard .vcf any phone can import</Text></View>
        <Switch value={categories.contacts} disabled={busy} onValueChange={value => void toggle('contacts', value)} accessibilityLabel="Back up contacts" />
      </View>
      {sources === null ? <ActivityIndicator color="#5ea0ff" /> : null}
      {sources && !sources.length && !categories.photos && !categories.contacts ? <Text style={styles.empty}>No folders chosen. Add one, or turn on Photos & videos or Contacts, or desktop backups will fail.</Text> : null}
      {(sources || []).map(source => (
        <View key={source.uri} style={styles.row}>
          <Ionicons name="folder" size={16} color="#9db0c8" />
          <Text style={styles.name} numberOfLines={1}>{source.name}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={`Stop backing up ${source.name}`} disabled={busy} onPress={() => void remove(source)} hitSlop={8}>
            <Ionicons name="close-circle" size={20} color="#ff8a8a" />
          </Pressable>
        </View>
      ))}
      {message ? <Text style={styles.message}>{message}</Text> : null}
      <Pressable accessibilityRole="button" disabled={busy || (sources?.length ?? 0) >= MAX_SOURCES} onPress={() => void add()} style={[styles.button, (busy || (sources?.length ?? 0) >= MAX_SOURCES) && styles.disabled]}>
        <Ionicons name="add" size={18} color="#fff" />
        <Text style={styles.buttonText}>{busy ? 'Working…' : 'Add a folder'}</Text>
      </Pressable>
      <Text style={styles.hint}>Up to {MAX_SOURCES} folders. One backup covers up to 2,000 files and 1.5 GB; the rest is picked up next time.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {backgroundColor: '#0b1a2d', borderRadius: 16, borderWidth: 1, borderColor: '#1b3350', padding: 10, gap: 5, marginTop: 0},
  head: {flexDirection: 'row', alignItems: 'center', gap: 8},
  title: {color: '#fff', fontSize: 14, fontWeight: '800'},
  hint: {color: '#9db0c8', fontSize: 11, lineHeight: 15},
  empty: {color: '#ffd9a0', fontSize: 12},
  row: {flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, borderBottomColor: '#14283f', borderBottomWidth: 1},
  name: {color: '#fff', flex: 1, fontSize: 13, fontWeight: '600'},
  switchCopy: {flex: 1},
  sub: {color: '#9db0c8', fontSize: 11},
  message: {color: '#9ed0ff', fontSize: 12},
  button: {flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: '#2563eb', borderRadius: 12, paddingVertical: 8, marginTop: 2},
  buttonText: {color: '#fff', fontWeight: '800'},
  disabled: {opacity: 0.5},
});
