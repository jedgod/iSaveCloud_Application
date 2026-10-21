import React from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  LinearGradient,
} from "expo-linear-gradient";
import {
  Ionicons,
} from "@expo/vector-icons";
import type {
  RecoveryCenterData,
} from "../../types/recovery-center.types";
import {
  recoveryTheme,
} from "../../theme/recovery.theme";
import {useI18n} from '../../i18n/I18nProvider';

type Props = {
  liveLocation:
    RecoveryCenterData["liveLocation"];
  isCurrentInstallation: boolean;
  onRefreshLocation: () => void;
};

export function LiveLocationCard({
  liveLocation,
  isCurrentInstallation,
  onRefreshLocation,
}: Props) {
  const {t} = useI18n();
  const hasLocation =
    Boolean(
      liveLocation.location,
    );

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>
            {t('m.liveLocationCard.liveLocation')}
          </Text>

          <View style={styles.statusRow}>
            <View
              style={[
                styles.dot,
                {
                  backgroundColor:
                    hasLocation
                      ? recoveryTheme.colors
                          .success
                      : recoveryTheme.colors
                          .success,
                },
              ]}
            />

            <Text style={styles.statusText}>
              {hasLocation
                ? t('m.liveLocationCard.locationAvailable')
                : t('m.liveLocationCard.waitingForSignal')}
            </Text>
          </View>
        </View>

        <Pressable
          onPress={
            onRefreshLocation
          }
          style={({ pressed }) => [
            styles.refreshButton,
            pressed &&
              styles.pressed,
          ]}
        >
          <Ionicons
            name="refresh"
            size={20}
            color={
              recoveryTheme.colors
                .primaryBright
            }
          />
        </Pressable>
      </View>

      <LinearGradient
        colors={[
          recoveryTheme.colors
            .mapLight,
          recoveryTheme.colors
            .mapMid,
        ]}
        style={styles.map}
      >
        <Ionicons
          name="locate"
          size={70}
          color={
            recoveryTheme.colors
              .primary
          }
        />

        <Text style={styles.mapText}>
          {hasLocation
            ? liveLocation.location
                ?.address ??
              "Location captured"
            : t('m.liveLocationCard.noLocationSignalYet')}
        </Text>

        {hasLocation ? (
          <Text style={styles.coordinates}>
            {liveLocation.location
              ?.latitude.toFixed(
                5,
              )}
            ,{" "}
            {liveLocation.location
              ?.longitude.toFixed(
                5,
              )}
          </Text>
        ) : null}
      </LinearGradient>

      <View style={styles.note}>
        <Text style={styles.noteText}>
          {isCurrentInstallation
            ? t('m.liveLocationCard.thisDeviceCanReportAnd')
            : t('m.liveLocationCard.thisRegisteredDeviceCanReceive')}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius:
      recoveryTheme.radius.large,
    borderWidth: 1,
    borderColor:
      recoveryTheme.colors.border,
    backgroundColor:
      recoveryTheme.colors.surface,
    overflow: "hidden",
  },

  header: {
    minHeight: 120,
    padding: 22,
    flexDirection: "row",
    alignItems: "center",
    justifyContent:
      "space-between",
  },

  title: {
    color:
      recoveryTheme.colors
        .textPrimary,
    fontSize: 24,
    fontWeight: "900",
  },

  statusRow: {
    marginTop: 10,
    flexDirection: "row",
    alignItems: "center",
  },

  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },

  statusText: {
    marginLeft: 9,
    color:
      recoveryTheme.colors
        .textSecondary,
    fontSize: 15,
  },

  refreshButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor:
      recoveryTheme.colors.border,
    backgroundColor:
      recoveryTheme.colors
        .surfaceElevated,
  },

  pressed: {
    opacity: 0.72,
  },

  map: {
    minHeight: 360,
    alignItems: "center",
    justifyContent: "center",
  },

  mapText: {
    marginTop: 18,
    color:
      recoveryTheme.colors
        .mapDark,
    fontSize: 18,
    fontWeight: "700",
    textAlign: "center",
  },

  coordinates: {
    marginTop: 8,
    color:
      recoveryTheme.colors
        .mapDark,
    fontSize: 13,
  },

  note: {
    minHeight: 130,
    padding: 22,
    justifyContent: "center",
    backgroundColor:
      recoveryTheme.colors
        .surfaceElevated,
  },

  noteText: {
    color:
      recoveryTheme.colors
        .textSecondary,
    fontSize: 14,
    lineHeight: 22,
  },
});

