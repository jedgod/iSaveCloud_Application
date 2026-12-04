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
import type {
  RecoveryCaseSummary,
} from "../../types/recovery-center.types";
import {
  recoveryTheme,
} from "../../theme/recovery.theme";
import {useI18n} from '../../i18n/I18nProvider';

type Props = {
  item: RecoveryCaseSummary;
  onPress: () => void;
};

function statusColor(
  status:
    RecoveryCaseSummary["status"],
) {
  switch (status) {
    case "OPEN":
      return recoveryTheme.colors
        .success;
    case "INVESTIGATING":
      return recoveryTheme.colors
        .warning;
    case "RECOVERED":
      return recoveryTheme.colors
        .primaryBright;
    case "CLOSED":
      return recoveryTheme.colors
        .textMuted;
    case "SUSPENDED":
      return recoveryTheme.colors
        .danger;
  }
}

export function RecoveryCaseCard({
  item,
  onPress,
}: Props) {
  const {t} = useI18n();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        pressed &&
          styles.pressed,
      ]}
    >
      <View style={styles.iconWrap}>
        <Ionicons
          name="folder-open"
          size={20}
          color={
            recoveryTheme.colors
              .textPrimary
          }
        />
      </View>

      <View style={styles.copy}>
        <Text style={styles.title}>
          {t('m.recoveryCaseCard.case')}{item.caseNumber}
        </Text>

        <Text style={styles.statusLine}>
          {t('web.registerDevice.status')}{" "}
          <Text
            style={{
              color: statusColor(
                item.status,
              ),
            }}
          >
            {formatStatus(
              item.status,
            )}
          </Text>
        </Text>

        <Text style={styles.updated}>
          {t('m.recoveryCaseCard.updated')}{" "}
          {new Date(
            item.updatedAt,
          ).toLocaleString()}
        </Text>
      </View>

      <Ionicons
        name="chevron-forward"
        size={20}
        color={
          recoveryTheme.colors
            .textMuted
        }
      />
    </Pressable>
  );
}

function formatStatus(
  status: string,
) {
  return status
    .toLowerCase()
    .replace(
      /\b\w/g,
      (char) =>
        char.toUpperCase(),
    );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 68,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: 1,
    borderBottomColor:
      recoveryTheme.colors.border,
  },

  pressed: {
    opacity: 0.74,
  },

  iconWrap: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor:
      recoveryTheme.colors.primary,
  },

  copy: {
    flex: 1,
    marginLeft: 10,
  },

  title: {
    color:
      recoveryTheme.colors
        .textPrimary,
    fontSize: 15,
    fontWeight: "900",
  },

  statusLine: {
    marginTop: 3,
    color:
      recoveryTheme.colors
        .textSecondary,
    fontSize: 12,
  },

  updated: {
    marginTop: 2,
    color:
      recoveryTheme.colors
        .textMuted,
    fontSize: 11,
  },
});

