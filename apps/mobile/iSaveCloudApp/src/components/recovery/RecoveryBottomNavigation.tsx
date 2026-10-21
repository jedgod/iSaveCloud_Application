import React from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  Ionicons,
} from "@expo/vector-icons";
import {
  recoveryTheme,
} from "../../theme/recovery.theme";
import {useI18n} from '../../i18n/I18nProvider';

export type RecoveryTab =
  | "DASHBOARD"
  | "DEVICES"
  | "RECOVERY"
  | "FAMILY"
  | "MORE";

type Props = {
  activeTab: RecoveryTab;
  onChange: (
    tab: RecoveryTab,
  ) => void;
};

const tabs: Array<{
  id: RecoveryTab;
  icon:
    | keyof typeof Ionicons.glyphMap;
  label: string;
}> = [
  {
    id: "DASHBOARD",
    icon: "home-outline",
    label: "Dashboard",
  },
  {
    id: "DEVICES",
    icon:
      "phone-portrait-outline",
    label: "Devices",
  },
  {
    id: "RECOVERY",
    icon: "locate",
    label: "Recovery",
  },
  {
    id: "FAMILY",
    icon: "people-outline",
    label: "Family",
  },
  {
    id: "MORE",
    icon: "menu-outline",
    label: "More",
  },
];

export function RecoveryBottomNavigation({
  activeTab,
  onChange,
}: Props) {
  const {tx} = useI18n();
  return (
    <View style={styles.nav}>
      {tabs.map((tab) => {
        const selected =
          tab.id === activeTab;

        return (
          <Pressable
            key={tab.id}
            onPress={() =>
              onChange(tab.id)
            }
            style={[
              styles.item,
              selected &&
                styles.itemActive,
            ]}
          >
            <Ionicons
              name={tab.icon}
              size={25}
              color={
                selected
                  ? recoveryTheme.colors
                      .primaryBright
                  : recoveryTheme.colors
                      .textMuted
              }
            />

            <Text
              style={[
                styles.label,
                selected &&
                  styles.labelActive,
              ]}
            >
              {tx(tab.label)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  nav: {
    flexDirection: "row",
    paddingHorizontal: 10,
    paddingTop: 8,
    paddingBottom: 10,
    borderRadius:
      recoveryTheme.radius.large,
    borderWidth: 1,
    borderColor:
      recoveryTheme.colors.border,
    backgroundColor:
      recoveryTheme.colors.surface,
  },

  item: {
    flex: 1,
    minHeight: 66,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 16,
  },

  itemActive: {
    backgroundColor:
      recoveryTheme.colors
        .primaryMuted,
  },

  label: {
    marginTop: 5,
    color:
      recoveryTheme.colors
        .textMuted,
    fontSize: 10,
    fontWeight: "700",
  },

  labelActive: {
    color:
      recoveryTheme.colors
        .primaryBright,
  },
});

