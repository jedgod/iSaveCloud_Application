import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {Ionicons} from '@expo/vector-icons';
import {LinearGradient} from 'expo-linear-gradient';

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

type Props = {icon: IoniconName; value: string; label: string; variant?: 'blue' | 'green'};

export function StatCard({icon, value, label, variant = 'blue'}: Props): React.JSX.Element {
  const gradient = variant === 'green' ? (['#087A50', '#0DAE68'] as const) : (['#2466EB', '#41A7FF'] as const);

  return (
    <View style={[styles.card, variant === 'blue' ? styles.cardWide : styles.cardCompact]}>
      <LinearGradient colors={gradient} style={styles.iconCircle}>
        {variant === 'green' ? (
          <>
            <Ionicons name="sync-outline" size={25} color="#25F29A" />
            <Text style={styles.recoveryBadgeText}>24</Text>
          </>
        ) : (
          <Ionicons name={icon} size={20} color="#FFFFFF" />
        )}
      </LinearGradient>

      <View style={styles.copy}>
        <Text style={styles.value}>{value}</Text>
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.88} style={styles.label}>{label}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    height: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: 10,
    borderRadius: 17,
    backgroundColor: 'rgba(23, 43, 73, 0.90)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  cardWide: {flex: 1.03},
  cardCompact: {flex: 0.97},
  iconCircle: {width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center'},
  recoveryBadgeText: {position: 'absolute', color: '#25F29A', fontSize: 7.5, fontWeight: '900'},
  copy: {flex: 1},
  value: {color: '#FFFFFF', fontSize: 20, lineHeight: 23, fontWeight: '900', letterSpacing: -0.45},
  label: {marginTop: 2, color: '#C8D4E6', fontSize: 10.5, fontWeight: '400'},
});
