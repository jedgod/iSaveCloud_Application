import {DeviceImage} from "../DeviceImage";
import React from "react";
import {StyleSheet, Text, View} from "react-native";
import {Ionicons} from "@expo/vector-icons";
import type {MobileDevice} from "../../types/devices.types";
import {devicesTheme} from "../../theme/devices.theme";
import {useI18n} from '../../i18n/I18nProvider';

type Props = {
  device: MobileDevice;
};

/** The Devices screen only lists and registers devices; triggers (locate, lock, backup, transfer, details, photos...) live in Recovery > Device Triggers. */
export function DeviceCard({device}: Props) {
  const {t} = useI18n();
  const offline = device.connectionStatus !== "ONLINE";

  return (
    <View style={styles.card}>
      <View style={styles.deviceTop}>
        <View style={styles.imageWrap}>
          {/* The picture is never a stored URL: it is the server-resolved catalog image for this model (authenticated, held in memory). */}
          <DeviceImage
            deviceId={String(device.id)}
            width={34}
            height={52}
            fallback={<Ionicons name="phone-portrait" size={28} color={devicesTheme.colors.primaryBright} />}
          />
          <View style={[styles.connectionDot, {backgroundColor: offline ? devicesTheme.colors.danger : devicesTheme.colors.success}]} />
        </View>

        <View style={styles.deviceCopy}>
          <Text style={styles.name} numberOfLines={1}>{device.displayName}</Text>
          <Text style={styles.meta} numberOfLines={1}>
            {[device.manufacturer, device.modelNumber].filter(Boolean).join(" ")} · {formatOsVersion(device)}
          </Text>
          <Text style={styles.lastSeen}>
            {t('m.deviceCard.lastSeen')} {formatLastSeen(device.lastSeenAt)}
          </Text>
        </View>

        <View style={[styles.statusPill, {backgroundColor: offline ? devicesTheme.colors.dangerSoft : devicesTheme.colors.successSoft}]}>
          <Text style={[styles.statusText, {color: offline ? devicesTheme.colors.danger : devicesTheme.colors.success}]}>
            {device.connectionStatus}
          </Text>
        </View>
      </View>
    </View>
  );
}

function formatOsVersion(
  device: MobileDevice,
): string {
  if (!device.osVersion) {
    return "OS unavailable";
  }

  const prefix =
    device.platform === "ios"
      ? "iOS"
      : "Android";

  return device.osVersion
    .toLowerCase()
    .startsWith(prefix.toLowerCase())
    ? device.osVersion
    : `${prefix} ${device.osVersion}`;
}

function formatLastSeen(
  value: string | null,
) {
  if (!value) {
    return "UNKNOWN";
  }

  const elapsed =
    Date.now() -
    new Date(value).getTime();

  if (elapsed < 60_000) {
    return "NOW";
  }

  const minutes =
    Math.floor(
      elapsed / 60_000,
    );

  if (minutes < 60) {
    return `${minutes}M AGO`;
  }

  const hours =
    Math.floor(
      minutes / 60,
    );

  return `${hours}H AGO`;
}

const styles = StyleSheet.create({
  card: {
    padding: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: devicesTheme.colors.border,
    backgroundColor: devicesTheme.colors.surface,
  },

  deviceTop: {
    flexDirection: "row",
    alignItems: "center",
  },

  imageWrap: {
    width: 44,
    height: 64,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: devicesTheme.colors.backgroundDeep,
    borderWidth: 1,
    borderColor: devicesTheme.colors.border,
  },

  connectionDot: {
    position: "absolute",
    right: 3,
    bottom: 4,
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 2,
    borderColor: devicesTheme.colors.surface,
  },

  deviceCopy: {
    flex: 1,
    marginLeft: 10,
  },

  name: {
    color: devicesTheme.colors.textPrimary,
    fontSize: 15,
    fontWeight: "900",
  },

  meta: {
    marginTop: 2,
    color: devicesTheme.colors.textSecondary,
    fontSize: 11,
  },

  lastSeen: {
    marginTop: 3,
    color: devicesTheme.colors.success,
    fontSize: 11,
    fontWeight: "900",
  },

  statusPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },

  statusText: {
    fontSize: 10,
    fontWeight: "900",
  },
});
