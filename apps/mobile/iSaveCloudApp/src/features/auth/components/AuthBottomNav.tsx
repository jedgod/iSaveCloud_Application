import React from 'react';
import {Platform, Pressable, StyleSheet, Text, View} from 'react-native';
import {Ionicons} from '@expo/vector-icons';
import {LinearGradient} from 'expo-linear-gradient';
import {useI18n} from '../../../i18n/I18nProvider';

type Tab = 'login' | 'shield' | 'devices' | 'support';

type ItemProps = {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  active?: boolean;
  onPress: () => void;
};

function NavItem({icon, label, active, onPress}: ItemProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({pressed}) => [styles.item, pressed && styles.pressed]}>
      <Ionicons name={icon} size={24} color={active ? '#3185FF' : '#D4DDED'} />
      <Text style={[styles.itemText, active && styles.itemTextActive]}>{label}</Text>
    </Pressable>
  );
}

type Props = {active?: Tab; onNavigate?: (tab: Tab) => void};

export function AuthBottomNav({active = 'login', onNavigate}: Props): React.JSX.Element {
  const {t} = useI18n();
  function go(tab: Tab) {
    onNavigate?.(tab);
  }

  return (
    <View style={styles.container}>
      <NavItem icon="lock-closed" label={t('auth.login')} active={active === 'login'} onPress={() => go('login')} />
      <NavItem
        icon="shield-checkmark-outline"
        label={t('m.authBottomNav.shield')}
        active={active === 'shield'}
        onPress={() => go('shield')}
      />

      <View style={styles.centerButtonOuter}>
        <LinearGradient colors={['#3893FF', '#1F59E8']} style={styles.centerButton}>
          <Ionicons name="cloud-outline" size={39} color="#FFFFFF" />
          <View style={styles.centerShield}>
            <Ionicons name="shield" size={19} color="#FFFFFF" />
            <Ionicons name="lock-closed" size={8} color="#2774F2" style={styles.centerLock} />
          </View>
        </LinearGradient>
      </View>

      <NavItem
        icon="phone-portrait-outline"
        label={t('web.userProfileDropdown.devices')}
        active={active === 'devices'}
        onPress={() => go('devices')}
      />
      <NavItem icon="headset-outline" label={t('nav.support')} active={active === 'support'} onPress={() => go('support')} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    height: Platform.OS === 'ios' ? 105 : 112,
    paddingHorizontal: 14,
    paddingTop: 15,
    // Android 15+ draws app content behind the system navigation area. Keep
    // every custom navigation control above the phone's gesture/button bar.
    paddingBottom: Platform.OS === 'ios' ? 25 : 42,
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(10, 29, 58, 0.98)',
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.06)',
  },
  item: {width: 58, alignItems: 'center', justifyContent: 'center', gap: 5},
  itemText: {color: '#D4DDED', fontSize: 11, fontWeight: '600'},
  itemTextActive: {color: '#3185FF'},
  centerButtonOuter: {
    width: 70,
    height: 70,
    marginTop: -35,
    borderRadius: 35,
    padding: 4,
    backgroundColor: '#12396D',
    shadowColor: '#2D7CFF',
    shadowOpacity: 0.6,
    shadowRadius: 24,
    shadowOffset: {width: 0, height: 10},
    elevation: 18,
  },
  centerButton: {flex: 1, borderRadius: 31, alignItems: 'center', justifyContent: 'center'},
  centerShield: {position: 'absolute', alignItems: 'center', justifyContent: 'center'},
  centerLock: {position: 'absolute'},
  pressed: {opacity: 0.72},
});
