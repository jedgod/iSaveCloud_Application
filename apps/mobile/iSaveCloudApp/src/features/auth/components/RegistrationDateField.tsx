import React, {useMemo, useState} from 'react';
import {Modal, Pressable, StyleSheet, Text, View} from 'react-native';
import {Ionicons} from '@expo/vector-icons';

type Props = {label: string; icon: React.ComponentProps<typeof Ionicons>['name']; value: string; placeholder: string; error?: string; onSelect: (value: string) => void};
const pad = (value: number) => String(value).padStart(2, '0');
const dateText = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export function RegistrationDateField({label, icon, value, placeholder, error, onSelect}: Props) {
  const maximum = new Date();
  maximum.setFullYear(maximum.getFullYear() - 18);
  const minimum = new Date(1900, 0, 1);
  const initialDate = value && !Number.isNaN(new Date(`${value}T00:00:00`).getTime()) ? new Date(`${value}T00:00:00`) : maximum;
  const [visible, setVisible] = useState(false);
  const [month, setMonth] = useState(new Date(initialDate.getFullYear(), initialDate.getMonth(), 1));
  const [selected, setSelected] = useState(initialDate);
  const monthLabel = useMemo(() => month.toLocaleDateString(undefined, {month: 'long', year: 'numeric'}), [month]);
  const firstOffset = (new Date(month.getFullYear(), month.getMonth(), 1).getDay() + 6) % 7;
  const dayCount = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const days: Array<number | null> = [...Array(firstOffset).fill(null), ...Array.from({length: dayCount}, (_, index) => index + 1)];
  while (days.length % 7) days.push(null);
  const monthStart = new Date(month.getFullYear(), month.getMonth(), 1);
  const previousDisabled = monthStart.getTime() <= new Date(minimum.getFullYear(), minimum.getMonth(), 1).getTime();
  const nextDisabled = monthStart.getTime() >= new Date(maximum.getFullYear(), maximum.getMonth(), 1).getTime();

  function open() {
    const next = value && !Number.isNaN(new Date(`${value}T00:00:00`).getTime()) ? new Date(`${value}T00:00:00`) : maximum;
    setSelected(next);
    setMonth(new Date(next.getFullYear(), next.getMonth(), 1));
    setVisible(true);
  }

  function chooseDay(day: number) { setSelected(new Date(month.getFullYear(), month.getMonth(), day)); }

  return (
    <View style={styles.group}>
      <Text style={styles.label}>{label}</Text>
      <Pressable accessibilityRole="button" onPress={open} style={[styles.trigger, error ? styles.invalid : null]}>
        <Ionicons name={icon} size={21} color="#7A889F" />
        <Text style={[styles.value, !value ? styles.placeholder : null]}>{value || placeholder}</Text>
        <Ionicons name="calendar-outline" size={20} color="#7A889F" />
      </Pressable>
      {error ? <Text style={styles.error}>{error}</Text> : null}

      <Modal visible={visible} animationType="slide" transparent onRequestClose={() => setVisible(false)}>
        <View style={styles.scrim}>
          <View style={styles.sheet}>
            <View style={styles.header}><Text style={styles.title}>{label}</Text><Pressable onPress={() => setVisible(false)} hitSlop={12}><Ionicons name="close" size={24} color="#38516F" /></Pressable></View>
            <Text style={styles.helper}>You must be at least 18 years old.</Text>
            <View style={styles.monthRow}>
              <Pressable disabled={previousDisabled} onPress={() => setMonth(current => new Date(current.getFullYear(), current.getMonth() - 1, 1))} style={styles.arrow}><Ionicons name="chevron-back" size={22} color={previousDisabled ? '#C4CCD7' : '#1760E8'} /></Pressable>
              <Text style={styles.monthLabel}>{monthLabel}</Text>
              <Pressable disabled={nextDisabled} onPress={() => setMonth(current => new Date(current.getFullYear(), current.getMonth() + 1, 1))} style={styles.arrow}><Ionicons name="chevron-forward" size={22} color={nextDisabled ? '#C4CCD7' : '#1760E8'} /></Pressable>
            </View>
            <View style={styles.grid}>
              {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((day, index) => <Text key={`${day}${index}`} style={styles.weekday}>{day}</Text>)}
              {days.map((day, index) => {
                const date = day ? new Date(month.getFullYear(), month.getMonth(), day) : null;
                const enabled = Boolean(date && date.getTime() >= minimum.getTime() && date.getTime() <= maximum.getTime());
                const active = Boolean(date && dateText(date) === dateText(selected));
                return <Pressable key={`${day ?? 'blank'}-${index}`} disabled={!enabled} onPress={() => day && chooseDay(day)} style={[styles.dayCell, active ? styles.selectedCell : null]}>{day ? <Text style={[styles.dayText, !enabled ? styles.disabledText : null, active ? styles.selectedText : null]}>{day}</Text> : null}</Pressable>;
              })}
            </View>
            <View style={styles.actions}>
              <Pressable onPress={() => setVisible(false)} style={styles.cancel}><Text style={styles.cancelText}>Cancel</Text></Pressable>
              <Pressable onPress={() => { onSelect(dateText(selected)); setVisible(false); }} style={styles.confirm}><Text style={styles.confirmText}>Use date</Text></Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  group: {marginBottom: 14}, label: {marginBottom: 8, color: '#17355E', fontSize: 14, fontWeight: '800'},
  trigger: {minHeight: 55, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', borderWidth: 1.2, borderColor: '#D4DDEB', borderRadius: 13, backgroundColor: '#FFFFFF'}, invalid: {borderColor: '#DF4B4B'},
  value: {flex: 1, marginHorizontal: 12, color: '#132B4D', fontSize: 15}, placeholder: {color: '#8A96AA'}, error: {marginTop: 6, color: '#DF4B4B', fontSize: 12, fontWeight: '600'},
  scrim: {flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(12, 28, 50, .44)'}, sheet: {paddingHorizontal: 18, paddingBottom: 26, borderTopLeftRadius: 22, borderTopRightRadius: 22, backgroundColor: '#FFFFFF'},
  header: {minHeight: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'}, title: {color: '#17355E', fontSize: 17, fontWeight: '800'}, helper: {marginBottom: 14, color: '#74839A', fontSize: 13},
  monthRow: {height: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'}, arrow: {width: 42, height: 42, alignItems: 'center', justifyContent: 'center'}, monthLabel: {color: '#263F60', fontSize: 16, fontWeight: '800'},
  grid: {flexDirection: 'row', flexWrap: 'wrap'}, weekday: {width: '14.2857%', paddingVertical: 10, color: '#74839A', textAlign: 'center', fontSize: 12, fontWeight: '800'},
  dayCell: {width: '14.2857%', height: 44, alignItems: 'center', justifyContent: 'center'}, dayText: {color: '#263F60', fontSize: 15}, disabledText: {color: '#C4CCD7'}, selectedCell: {borderRadius: 22, backgroundColor: '#1760E8'}, selectedText: {color: '#FFFFFF', fontWeight: '800'},
  actions: {marginTop: 18, flexDirection: 'row', justifyContent: 'flex-end', gap: 12}, cancel: {paddingHorizontal: 18, paddingVertical: 12}, cancelText: {color: '#526782', fontWeight: '700'}, confirm: {paddingHorizontal: 20, paddingVertical: 12, borderRadius: 12, backgroundColor: '#1760E8'}, confirmText: {color: '#FFFFFF', fontWeight: '800'},
});
