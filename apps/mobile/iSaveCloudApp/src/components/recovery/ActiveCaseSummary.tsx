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
                    .success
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
        size={52}
        color="rgba(46,107,255,0.08)"
        style={styles.watermark}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    minHeight: 70,
    padding: 12,
    flexDirection: "row",
    alignItems: "flex-start",
    borderRadius: 14,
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
    fontSize: 11,
    fontWeight: "900",
  },

  title: {
    marginTop: 3,
    color:
      recoveryTheme.colors
        .textPrimary,
    fontSize: 16,
    fontWeight: "900",
  },

  subtitle: {
    marginTop: 2,
    color:
      recoveryTheme.colors
        .textSecondary,
    fontSize: 12,
  },

  badge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },

  badgeText: {
    color:
      recoveryTheme.colors
        .textPrimary,
    fontSize: 11,
    fontWeight: "900",
  },

  watermark: {
    position: "absolute",
    right: 24,
    bottom: 4,
  },
});

