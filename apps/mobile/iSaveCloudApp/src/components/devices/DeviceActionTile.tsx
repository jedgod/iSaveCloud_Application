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

type Props = {
  icon:
    | keyof typeof Ionicons.glyphMap;
  label: string;
  iconColor: string;
  iconBackground: string;
  disabled?: boolean;
  onPress: () => void;
};

export function DeviceActionTile({
  icon,
  label,
  iconColor,
  iconBackground,
  disabled = false,
  onPress,
}: Props) {
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.tile,
        disabled &&
          styles.disabled,
        pressed &&
          !disabled &&
          styles.pressed,
      ]}
    >
      <View
        style={[
          styles.iconWrap,
          {
            backgroundColor:
              iconBackground,
          },
        ]}
      >
        <Ionicons
          name={icon}
          size={24}
          color={iconColor}
        />
      </View>

      <Text style={styles.label}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tile: {
    width: "31.7%",
    minHeight: 122,
    paddingHorizontal: 8,
    alignItems: "center",
    justifyContent: "center",
    borderRadius:
      devicesTheme.radius.medium,
    borderWidth: 1,
    borderColor:
      devicesTheme.colors.border,
    backgroundColor:
      devicesTheme.colors
        .surfaceElevated,
  },

  disabled: {
    opacity: 0.38,
  },

  pressed: {
    opacity: 0.74,
    transform: [
      {
        scale: 0.98,
      },
    ],
  },

  iconWrap: {
    width: 48,
    height: 48,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },

  label: {
    marginTop: 11,
    color:
      devicesTheme.colors.textPrimary,
    fontSize: 13,
    fontWeight: "800",
    textAlign: "center",
  },
});

