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
  value: string;
  label?: string;
  indicatorColor?: string;
  onPress?: () => void;
  variant?: "stat" | "action";
};

export function DeviceSummaryTile({
  icon,
  value,
  label,
  indicatorColor,
  onPress,
  variant = "stat",
}: Props) {
  if (variant === "action") {
    const actionContent = (
      <View style={styles.actionTile}>
        <Ionicons
          name={icon}
          size={24}
          color={
            devicesTheme.colors
              .primaryBright
          }
        />

        <Text
          style={styles.actionLabel}
          numberOfLines={1}
        >
          {value}
        </Text>
      </View>
    );

    if (!onPress) {
      return actionContent;
    }

    return (
      <Pressable
        onPress={onPress}
        style={({ pressed }) => [
          styles.pressable,
          pressed && styles.pressed,
        ]}
      >
        {actionContent}
      </Pressable>
    );
  }

  const content = (
    <View style={styles.tile}>
      <View style={styles.valueRow}>
        {indicatorColor ? (
          <View
            style={[
              styles.dot,
              {
                backgroundColor:
                  indicatorColor,
              },
            ]}
          />
        ) : null}

        <Text style={styles.value}>
          {value}
        </Text>

        <Ionicons
          name={icon}
          size={21}
          color={
            devicesTheme.colors
              .primaryBright
          }
        />
      </View>

      <Text style={styles.label}>
        {label}
      </Text>
    </View>
  );

  if (!onPress) {
    return content;
  }

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.pressable,
        pressed && styles.pressed,
      ]}
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pressable: {
    flex: 1,
  },

  pressed: {
    opacity: 0.76,
  },

  tile: {
    flex: 1,
    minHeight: 54,
    padding: 8,
    borderWidth: 1,
    borderColor:
      devicesTheme.colors.border,
    backgroundColor:
      devicesTheme.colors.surface,
    borderRadius: 12,
  },

  valueRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent:
      "space-between",
  },

  dot: {
    width: 7,
    height: 7,
    marginRight: 6,
    borderRadius: 5,
  },

  value: {
    flex: 1,
    color:
      devicesTheme.colors.textPrimary,
    fontSize: 18,
    fontWeight: "900",
  },

  label: {
    marginTop: 3,
    color:
      devicesTheme.colors.textSecondary,
    fontSize: 11,
  },

  actionTile: {
    flex: 1,
    minHeight: 54,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 2,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor:
      devicesTheme.colors.border,
    backgroundColor:
      devicesTheme.colors.surface,
    borderRadius: 12,
  },

  actionLabel: {
    marginTop: 8,
    width: "100%",
    color:
      devicesTheme.colors.primaryBright,
    fontSize: 11,
    fontWeight: "800",
    textAlign: "center",
  },
});

