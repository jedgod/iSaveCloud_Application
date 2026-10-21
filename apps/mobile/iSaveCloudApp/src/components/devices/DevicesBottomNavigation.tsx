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
  devicesTheme,
} from "../../theme/devices.theme";
import {useI18n} from '../../i18n/I18nProvider';

export type DevicesTab =
  | "DASHBOARD"
  | "DEVICES"
  | "RECOVERY"
  | "FAMILY"
  | "MORE";

type Props = {
  activeTab: DevicesTab;
  onChange: (
    tab: DevicesTab,
  ) => void;
};

const tabs: Array<{
  id: DevicesTab;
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
    icon: "phone-portrait",
    label: "Devices",
  },
  {
    id: "RECOVERY",
    icon: "locate-outline",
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

export function DevicesBottomNavigation({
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
                  ? devicesTheme.colors
                      .primaryBright
                  : devicesTheme.colors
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
      devicesTheme.radius.large,
    borderWidth: 1,
    borderColor:
      devicesTheme.colors.border,
    backgroundColor:
      devicesTheme.colors.surface,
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
      devicesTheme.colors
        .primaryMuted,
  },

  label: {
    marginTop: 5,
    color:
      devicesTheme.colors.textMuted,
    fontSize: 10,
    fontWeight: "700",
  },

  labelActive: {
    color:
      devicesTheme.colors
        .primaryBright,
  },
});

