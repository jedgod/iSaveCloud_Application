import React, {useMemo, useState} from 'react';
import {FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {Ionicons} from '@expo/vector-icons';

type Props = {
  label: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  placeholder: string;
  value: string;
  options: string[];
  error?: string;
  disabled?: boolean;
  allowManual?: boolean;
  onSelect: (value: string) => void;
};

export function RegistrationChoiceField({label, icon, placeholder, value, options, error, disabled, allowManual, onSelect}: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const filtered = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();
    return options.filter(option => !normalized || option.toLocaleLowerCase().includes(normalized));
  }, [options, query]);

  function close() { setOpen(false); setQuery(''); }
  function choose(option: string) { onSelect(option); close(); }

  return (
    <View style={styles.group}>
      <Text style={styles.label}>{label}</Text>
      <Pressable accessibilityRole="button" accessibilityState={{disabled: Boolean(disabled)}} onPress={() => !disabled && setOpen(true)} style={[styles.trigger, error ? styles.invalid : null, disabled ? styles.disabled : null]}>
        <Ionicons name={icon} size={21} color="#7A889F" />
        <Text numberOfLines={1} style={[styles.value, !value ? styles.placeholder : null]}>{value || placeholder}</Text>
        <Ionicons name="chevron-down" size={19} color="#7A889F" />
      </Pressable>
      {error ? <Text style={styles.error}>{error}</Text> : null}

      <Modal visible={open} animationType="slide" transparent onRequestClose={close}>
        <View style={styles.scrim}>
          <View style={styles.sheet}>
            <View style={styles.header}>
              <Text style={styles.title}>{label}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={close} hitSlop={12}><Ionicons name="close" size={24} color="#38516F" /></Pressable>
            </View>
            <View style={styles.search}>
              <Ionicons name="search-outline" size={19} color="#7A889F" />
              <TextInput value={query} onChangeText={setQuery} placeholder="Search" placeholderTextColor="#8A96AA" style={styles.searchInput} autoCorrect={false} />
            </View>
            <FlatList
              keyboardShouldPersistTaps="handled"
              data={filtered}
              keyExtractor={item => item}
              renderItem={({item}) => <Pressable onPress={() => choose(item)} style={styles.option}><Text style={styles.optionText}>{item}</Text>{item === value ? <Ionicons name="checkmark" size={20} color="#1760E8" /> : null}</Pressable>}
              ListFooterComponent={allowManual ? <Pressable onPress={() => choose('__manual__')} style={styles.option}><Text style={styles.manual}>Not listed — enter it manually</Text></Pressable> : null}
              ListEmptyComponent={<Text style={styles.empty}>No options found.</Text>}
            />
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  group: {marginBottom: 14}, label: {marginBottom: 8, color: '#17355E', fontSize: 14, fontWeight: '800'},
  trigger: {minHeight: 55, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', borderWidth: 1.2, borderColor: '#D4DDEB', borderRadius: 13, backgroundColor: '#FFFFFF'},
  invalid: {borderColor: '#DF4B4B'}, disabled: {backgroundColor: '#F1F4F8'}, value: {flex: 1, marginHorizontal: 12, color: '#132B4D', fontSize: 15}, placeholder: {color: '#8A96AA'},
  error: {marginTop: 6, color: '#DF4B4B', fontSize: 12, fontWeight: '600'},
  scrim: {flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(12, 28, 50, .44)'},
  sheet: {maxHeight: '82%', paddingBottom: 24, paddingHorizontal: 18, borderTopLeftRadius: 22, borderTopRightRadius: 22, backgroundColor: '#FFFFFF'},
  header: {minHeight: 58, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'}, title: {color: '#17355E', fontSize: 17, fontWeight: '800'},
  search: {height: 48, marginBottom: 8, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#D4DDEB', borderRadius: 11}, searchInput: {flex: 1, marginLeft: 8, color: '#132B4D', fontSize: 15},
  option: {minHeight: 48, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#E6EBF2'}, optionText: {color: '#263F60', fontSize: 15}, manual: {color: '#1760E8', fontSize: 14, fontWeight: '700'}, empty: {paddingVertical: 20, color: '#74839A', textAlign: 'center'},
});
