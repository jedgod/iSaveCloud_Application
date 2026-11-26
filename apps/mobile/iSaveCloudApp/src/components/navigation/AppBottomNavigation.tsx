import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {Ionicons} from '@expo/vector-icons';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {colors} from '../../theme/dashboard.theme';
import {useI18n} from '../../i18n/I18nProvider';

/**
 * The one bottom navigation used by every main screen (Dashboard, Devices, Recovery, Family, More and their sub-pages): same five tabs, icons, labels,
 * sizes and colours everywhere, so moving between screens never changes how the bar looks. The selected tab shows a filled icon.
 */
export type AppTab = 'DASHBOARD' | 'DEVICES' | 'RECOVERY' | 'FAMILY' | 'MORE';

type I18nKey = Parameters<ReturnType<typeof useI18n>['t']>[0];
type TabDef = {id: AppTab; idle: keyof typeof Ionicons.glyphMap; active: keyof typeof Ionicons.glyphMap; label: I18nKey};
const TABS: TabDef[] = [
  {id: 'DASHBOARD', idle: 'home-outline', active: 'home', label: 'nav.dashboard'},
  {id: 'DEVICES', idle: 'phone-portrait-outline', active: 'phone-portrait', label: 'web.userProfileDropdown.devices'},
  {id: 'RECOVERY', idle: 'locate-outline', active: 'locate', label: 'm.dashboardScreen.recovery'},
  {id: 'FAMILY', idle: 'people-outline', active: 'people', label: 'nav.family'},
  {id: 'MORE', idle: 'menu-outline', active: 'menu', label: 'web.deviceMoreMenu.more'},
];

type BarProps = {activeTab: AppTab; onChange: (tab: AppTab) => void};

/** The bar itself. */
export function AppBottomNavigation({activeTab, onChange}: BarProps) {
  const {t} = useI18n();
  return (
    <View style={styles.bar}>
      {TABS.map(tab => {
        const selected = tab.id === activeTab;
        const label = t(tab.label);
        return (
          <Pressable
            accessibilityLabel={label}
            accessibilityRole="tab"
            accessibilityState={{selected}}
            key={tab.id}
            onPress={() => onChange(tab.id)}
            style={[styles.item, selected && styles.itemActive]}>
            <Ionicons name={selected ? tab.active : tab.idle} size={22} color={selected ? colors.primaryBright : colors.textMuted} />
            <Text style={[styles.label, selected && styles.labelActive]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** The bar in its dock at the bottom edge, clear of the phone's own navigation area. */
export function AppBottomDock({activeTab, onChange}: BarProps) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.dock, {paddingBottom: Math.max(insets.bottom, 8)}]}>
      <AppBottomNavigation activeTab={activeTab} onChange={onChange} />
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    backgroundColor: colors.backgroundDeep,
    borderTopColor: colors.border,
    borderTopWidth: 1,
    paddingHorizontal: 12,
    paddingTop: 4,
  },
  bar: {
    flexDirection: 'row',
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  item: {
    flex: 1,
    minHeight: 50,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
  },
  itemActive: {
    backgroundColor: colors.primaryMuted,
  },
  label: {
    marginTop: 2,
    color: colors.textMuted,
    fontSize: 10,
    fontWeight: '700',
  },
  labelActive: {
    color: colors.primaryBright,
  },
});
