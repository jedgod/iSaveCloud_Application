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
          size={20}
          color={iconColor}
        />
      </View>

      <Text
        style={styles.label}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.75}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // Equal-width cell in a four-per-row grid (the row supplies the gaps).
  tile: {
    flex: 1,
    minHeight: 88,
    paddingHorizontal: 4,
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
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },

  label: {
    marginTop: 7,
    color:
      devicesTheme.colors.textPrimary,
    fontSize: 11,
    fontWeight: "800",
    textAlign: "center",
  },
});

