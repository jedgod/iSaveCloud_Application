import DevicePhotosModal from "../../features/devices/DevicePhotosModal";
import DeviceTransferModal from "../../features/devices/DeviceTransferModal";
import DeviceDetailsModal from "../../features/devices/DeviceDetailsModal";
import {DeviceImage} from "../DeviceImage";
import React, {
  useMemo,
  useState,
} from "react";
import {
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  Ionicons,
} from "@expo/vector-icons";
import type {
  DeviceAction,
  MobileDevice,
} from "../../types/devices.types";
import {
  devicesTheme,
} from "../../theme/devices.theme";
import {
  DeviceActionTile,
} from "./DeviceActionTile";
import {useI18n} from '../../i18n/I18nProvider';

type Props = {
  device: MobileDevice;
  onAction: (
    action: DeviceAction,
    device: MobileDevice,
  ) => void;
};

const ACTIONS_PER_ROW = 4;

export function DeviceCard({
  device,
  onAction,
}: Props) {
  const {t} = useI18n();
  const [photosOpen, setPhotosOpen] = useState(false); // R8.4 owner photos
  const [transferOpen, setTransferOpen] = useState(false); // R8.5 ownership transfer
  const [detailsOpen, setDetailsOpen] = useState(false); // details, rename, activity, commands, settings
  const remoteControlsDisabled =
    device.isCurrentInstallation;

  const allActions =
    useMemo(
      () => [
        {
          id:
            "OWNERSHIP" as const,
          icon:
            "person-circle" as const,
          label:
            t('m.deviceCard.ownership'),
          iconColor:
            devicesTheme.colors.primaryBright,
          iconBackground:
            "#0E2A53",
          disabled: false,
        },
        {
          id:
            "MAP" as const,
          icon:
            "location" as const,
          label:
            t('m.deviceCard.map'),
          iconColor:
            devicesTheme.colors.success,
          iconBackground:
            devicesTheme.colors.successSoft,
          disabled: false,
        },
        {
          id:
            "LOCATE" as const,
          icon:
            "locate" as const,
          label:
            t('web.deviceListPanel.locate'),
          iconColor:
            devicesTheme.colors.primaryBright,
          iconBackground:
            "#0E2A53",
          disabled: false,
        },
        {
          id:
            "LOCK" as const,
          icon:
            "lock-closed" as const,
          label:
            t('web.advanced.lock'),
          iconColor:
            devicesTheme.colors.warning,
          iconBackground:
            devicesTheme.colors.warningSoft,
          disabled:
            remoteControlsDisabled ||
            !device.supportsRemoteLock,
        },
        {
          id:
            "LOST_MODE" as const,
          icon:
            "warning" as const,
          label:
            t('web.deviceListPanel.lostMode'),
          iconColor:
            devicesTheme.colors.danger,
          iconBackground:
            devicesTheme.colors.dangerSoft,
          disabled:
            remoteControlsDisabled ||
            !device.supportsLostMode,
        },
        {
          id:
            "PLAY_ALARM" as const,
          icon:
            "volume-high" as const,
          label:
            t('m.deviceCard.playAlarm'),
          iconColor:
            devicesTheme.colors.purple,
          iconBackground:
            "#26153A",
          disabled:
            remoteControlsDisabled ||
            !device.supportsAlarm,
        },
        {
          id:
            "PROTECTION" as const,
          icon:
            "shield-checkmark" as const,
          label:
            t('web.dashboard.protection'),
          iconColor:
            devicesTheme.colors.success,
          iconBackground:
            devicesTheme.colors.successSoft,
          disabled: false,
        },
        {
          id:
            "ENROLLMENT" as const,
          icon:
            "shield-half" as const,
          label:
            t('m.deviceCard.enrollment'),
          iconColor:
            devicesTheme.colors.primaryBright,
          iconBackground:
            "#0E2A53",
          disabled: false,
        },
        {
          id:
            "BACKUP" as const,
          icon:
            "cloud-upload" as const,
          label:
            t('web.backendControls.backup'),
          iconColor:
            devicesTheme.colors.cyan,
          iconBackground:
            "#07303A",
          disabled:
            !device.supportsBackup,
        },
        {
          id:
            "NOTIFY" as const,
          icon:
            "notifications" as const,
          label:
            t('m.deviceCard.notify'),
          iconColor:
            devicesTheme.colors.warning,
          iconBackground:
            devicesTheme.colors.warningSoft,
          disabled: false,
        },
        {
          id:
            "CASE" as const,
          icon:
            "folder" as const,
          label:
            t('m.deviceCard.case'),
          iconColor:
            devicesTheme.colors.purple,
          iconBackground:
            "#26153A",
          disabled: false,
        },
        {
          id:
            "TRANSFER" as const,
          icon:
            "swap-horizontal" as const,
          label:
            "Transfer",
          iconColor:
            devicesTheme.colors.warning,
          iconBackground:
            devicesTheme.colors.warningSoft,
          disabled: false,
        },
        {
          id:
            "DETAILS" as const,
          icon:
            "information-circle-outline" as const,
          label:
            "Details",
          iconColor:
            devicesTheme.colors.primaryBright,
          iconBackground:
            "#0E2A53",
          disabled: false,
        },
        {
          id:
            "PHOTOS" as const,
          icon:
            "images" as const,
          label:
            "Photos",
          iconColor:
            devicesTheme.colors.cyan,
          iconBackground:
            "#07303A",
          disabled: false,
        },
      ],
      [
        device,
        remoteControlsDisabled,
      ],
    );

  // Trigger actions (locate, lock, lost mode, alarm, backup, notify, case, protection, enrollment, ownership) live in Recovery > Device Triggers.
  const actions = allActions.filter(action => action.id === "TRANSFER" || action.id === "DETAILS" || action.id === "PHOTOS");

  // 3 controls lay out centred in one row.
  const rows: Array<typeof actions> = [];
  for (let i = 0; i < actions.length; i += ACTIONS_PER_ROW) {
    rows.push(actions.slice(i, i + ACTIONS_PER_ROW));
  }

  const offline =
    device.connectionStatus !==
    "ONLINE";

  return (
    <View style={styles.card}>
      <DeviceTransferModal visible={transferOpen} mode="send" deviceId={String(device.id)} deviceName={device.displayName} onClose={() => setTransferOpen(false)} />
      <DeviceDetailsModal visible={detailsOpen} deviceId={String(device.id)} deviceName={device.displayName} onClose={() => setDetailsOpen(false)} />
      <DevicePhotosModal visible={photosOpen} deviceId={String(device.id)} deviceName={device.displayName} onClose={() => setPhotosOpen(false)} />
      <View style={styles.deviceTop}>
        <View style={styles.imageWrap}>
          {/* The picture is never a stored URL: it is the server-resolved catalog image for this model (authenticated, in memory) or the drawn phone. */}
          {<DeviceImage
              deviceId={String(device.id)}
              width={52}
              height={80}
              fallback={
                <Ionicons
                  name="phone-portrait"
                  size={40}
                  color={
                    devicesTheme.colors
                      .primaryBright
                  }
                />
              }
            />}

          <View
            style={[
              styles.connectionDot,
              {
                backgroundColor:
                  offline
                    ? devicesTheme.colors
                        .danger
                    : devicesTheme.colors
                        .success,
              },
            ]}
          />
        </View>

        <View style={styles.deviceCopy}>
          <Text style={styles.name}>
            {device.displayName}
          </Text>

          <Text style={styles.meta}>
            {[
              device.manufacturer,
              device.modelNumber,
            ]
              .filter(Boolean)
              .join(" ")}
          </Text>

          <Text style={styles.meta}>
            {formatOsVersion(device)}
          </Text>

          <Text style={styles.lastSeen}>
            {t('m.deviceCard.lastSeen')}{" "}
            {formatLastSeen(
              device.lastSeenAt,
            )}
          </Text>
        </View>

        <View
          style={[
            styles.statusPill,
            {
              backgroundColor:
                offline
                  ? devicesTheme.colors
                      .dangerSoft
                  : devicesTheme.colors
                      .successSoft,
            },
          ]}
        >
          <Text
            style={[
              styles.statusText,
              {
                color:
                  offline
                    ? devicesTheme.colors
                        .danger
                    : devicesTheme.colors
                        .success,
              },
            ]}
          >
            {
              device.connectionStatus
            }
          </Text>
        </View>
      </View>

      {remoteControlsDisabled ? (
        <View style={styles.notice}>
          <Ionicons
            name="information-circle"
            size={20}
            color={
              devicesTheme.colors.warning
            }
          />

          <Text style={styles.noticeText}>
            {t('m.deviceCard.thisIsThePhoneCurrently')}
          </Text>
        </View>
      ) : null}

      <View style={styles.actionsGrid}>
        {rows.map((row, rowIndex) => (
          <View key={rowIndex} style={styles.actionsRow}>
            {/* A short last row is centred with blank cells so every tile stays the same width. */}
            {row.length < ACTIONS_PER_ROW ? (
              <View style={{flex: (ACTIONS_PER_ROW - row.length) / 2}} />
            ) : null}
            {row.map((action) => (
              <DeviceActionTile
                key={action.id}
                icon={action.icon}
                label={action.label}
                iconColor={
                  action.iconColor
                }
                iconBackground={
                  action.iconBackground
                }
                disabled={
                  action.disabled
                }
                onPress={() =>
                  action.id === "PHOTOS"
                    ? setPhotosOpen(true)
                    : action.id === "TRANSFER"
                    ? setTransferOpen(true)
                    : setDetailsOpen(true)
                }
              />
            ))}
            {row.length < ACTIONS_PER_ROW ? (
              <View style={{flex: (ACTIONS_PER_ROW - row.length) / 2}} />
            ) : null}
          </View>
        ))}
      </View>
      <Text style={{color: devicesTheme.colors.textMuted, fontSize: 11, marginTop: 6}}>
        Locate, lock, lost mode, backup and other triggers are in Recovery.
      </Text>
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
    padding: 12,
    borderRadius:
      devicesTheme.radius.large,
    borderWidth: 1,
    borderColor:
      devicesTheme.colors.border,
    backgroundColor:
      devicesTheme.colors.surface,
  },

  deviceTop: {
    flexDirection: "row",
    alignItems: "flex-start",
  },

  imageWrap: {
    width: 64,
    height: 92,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor:
      devicesTheme.colors
        .backgroundDeep,
    borderWidth: 1,
    borderColor:
      devicesTheme.colors.border,
  },

  deviceImage: {
    width: 52,
    height: 80,
    borderRadius: 10,
    resizeMode: "cover",
  },

  connectionDot: {
    position: "absolute",
    right: 5,
    bottom: 6,
    width: 15,
    height: 15,
    borderRadius: 8,
    borderWidth: 3,
    borderColor:
      devicesTheme.colors.surface,
  },

  deviceCopy: {
    flex: 1,
    marginLeft: 12,
  },

  name: {
    color:
      devicesTheme.colors.textPrimary,
    fontSize: 18,
    fontWeight: "900",
  },

  meta: {
    marginTop: 3,
    color:
      devicesTheme.colors.textSecondary,
    fontSize: 13,
  },

  lastSeen: {
    marginTop: 4,
    color:
      devicesTheme.colors.success,
    fontSize: 13,
    fontWeight: "900",
  },

  statusPill: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 999,
  },

  statusText: {
    fontSize: 12,
    fontWeight: "900",
  },

  notice: {
    marginTop: 10,
    padding: 9,
    flexDirection: "row",
    alignItems: "flex-start",
    borderRadius: 15,
    backgroundColor:
      devicesTheme.colors.warningSoft,
  },

  noticeText: {
    flex: 1,
    marginLeft: 9,
    color:
      devicesTheme.colors.textSecondary,
    fontSize: 12,
    lineHeight: 18,
  },

  actionsGrid: {
    marginTop: 10,
    gap: 6,
  },

  actionsRow: {
    flexDirection: "row",
    gap: 6,
  },
});
