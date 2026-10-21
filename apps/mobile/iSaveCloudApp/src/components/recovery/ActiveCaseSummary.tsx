import React from "react";
import {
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
  activeCase:
    | RecoveryCaseSummary
    | null;
  currentDeviceName: string;
};

export function ActiveCaseSummary({
  activeCase,
  currentDeviceName,
}: Props) {
  const {t} = useI18n();
  const safe =
    !activeCase;

  return (
    <View style={styles.card}>
      <View style={styles.copy}>
        <Text style={styles.eyebrow}>
          {t('m.activeCaseSummary.activeCase')}
        </Text>

        <Text style={styles.title}>
          {safe
            ? t('m.activeCaseSummary.noActiveCase')
            : `Case #${activeCase.caseNumber}`}
        </Text>

        <Text style={styles.subtitle}>
          {safe
            ? currentDeviceName
            : activeCase.deviceName}
        </Text>
      </View>

      <View
        style={[
          styles.badge,
          {
            backgroundColor:
              safe
                ? recoveryTheme.colors
                    .danger
                : recoveryTheme.colors
                    .warning,
          },
        ]}
      >
        <Text style={styles.badgeText}>
          {safe
            ? t('m.activeCaseSummary.safe')
            : activeCase.status}
        </Text>
      </View>

      <Ionicons
        name="shield-checkmark-outline"
        size={110}
        color="rgba(46,107,255,0.08)"
        style={styles.watermark}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    minHeight: 200,
    padding: 22,
    flexDirection: "row",
    alignItems: "flex-start",
    borderRadius:
      recoveryTheme.radius.large,
    borderWidth: 1,
    borderColor:
      recoveryTheme.colors
        .primaryMuted,
    backgroundColor:
      recoveryTheme.colors.surface,
    overflow: "hidden",
  },

  copy: {
    flex: 1,
  },

  eyebrow: {
    color:
      recoveryTheme.colors
        .primaryBright,
    fontSize: 14,
    fontWeight: "900",
  },

  title: {
    marginTop: 24,
    color:
      recoveryTheme.colors
        .textPrimary,
    fontSize: 27,
    fontWeight: "900",
  },

  subtitle: {
    marginTop: 10,
    color:
      recoveryTheme.colors
        .textSecondary,
    fontSize: 17,
  },

  badge: {
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 999,
  },

  badgeText: {
    color:
      recoveryTheme.colors
        .textPrimary,
    fontSize: 13,
    fontWeight: "900",
  },

  watermark: {
    position: "absolute",
    right: 34,
    bottom: 8,
  },
});

