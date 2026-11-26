import React, {
  useCallback,
  useEffect,
  useState,
} from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {SafeAreaView, useSafeAreaInsets} from "../components/industrial/SafeArea";
import {
  LinearGradient,
} from "expo-linear-gradient";
import {
  Ionicons,
} from "@expo/vector-icons";

import type {
  DeviceAction,
  DevicesResponse,
  MobileDevice,
} from "../types/devices.types";
import {
  activateLostMode,
  devicesFallback,
  listDevices,
  playDeviceAlarm,
  requestDeviceBackup,
  requestDeviceLocation,
  requestRemoteLock,
} from "../services/devices.service";
import {
  devicesTheme,
} from "../theme/devices.theme";
import {
  ISaveCloudCompactLogo,
} from "../components/devices/ISaveCloudCompactLogo";
import {
  DeviceSummaryTile,
} from "../components/devices/DeviceSummaryTile";
import {
  DeviceCard,
} from "../components/devices/DeviceCard";
import {
  DevicesBottomNavigation,
  type DevicesTab,
} from "../components/devices/DevicesBottomNavigation";
import {useI18n} from '../i18n/I18nProvider';
import DeviceTransferModal from "../features/devices/DeviceTransferModal";
import {secretFromInvitation} from "../services/deviceTransfer.service";
import {useStepUp} from "../features/auth/useStepUp";
import {StepUpPasswordModal} from "../features/auth/components/StepUpPasswordModal";
import {ApiError} from "../services/api-errors";

// Why the server refuses a remote command (R6/R7 zero-trust policy). OWNER_REQUIRED is also what an enrolment-less device looks like to the server,
// so it is explained as "not enrolled", never as "you are not the owner".
const COMMAND_REFUSALS: Record<string, string> = {
  OWNER_REQUIRED: 'This device is not enrolled for remote commands yet, so it cannot be located, locked or put in lost mode. It has to be enrolled and verified first.',
  ATTESTATION_REQUIRED: 'This device has not been verified yet. It has to be enrolled and verified before remote commands work.',
  ATTESTATION_STALE: 'This device has not checked in recently. Open iSaveCloud on it, then try again.',
  SAME_DEVICE_RESTRICTED: 'A phone cannot lock itself. Use another device or the web app.',
  OWNERSHIP_DISPUTED: 'This device has an ownership dispute, so remote commands are paused.',
  HIGH_RISK_REVIEW: 'This device is under a security review, so remote commands are paused.',
  ACCOUNT_RESTRICTED: 'Your account is restricted, so remote commands are not available.',
  MFA_STEP_UP_REQUIRED: 'Verify your two-step code to run this command. Turn on two-step verification in More → Settings → Security if it is off.',
};

type ScreenName =
  | "DASHBOARD"
  | "DEVICES"
  | "RECOVERY"
  | "FAMILY"
  | "MORE"
  | "REGISTER_DEVICE"
  | "OWNERSHIP"
  | "MAP"
  | "LOCATE"
  | "PROTECTION"
  | "ENROLLMENT"
  | "BACKUP"
  | "NOTIFY"
  | "CASE";

type Props = {
  accessToken?: string | null;
  onNavigate?: (
    screen: ScreenName,
    deviceId?: string,
  ) => void;
};

export function MyDevicesScreen({
  accessToken,
  onNavigate,
}: Props) {
  const {t} = useI18n();
  const insets =
    useSafeAreaInsets();

  const [data, setData] =
    useState<DevicesResponse>(
      devicesFallback,
    );

  const [loading, setLoading] =
    useState(false);

  const [refreshing, setRefreshing] =
    useState(false);

  const [activeTab, setActiveTab] =
    useState<DevicesTab>(
      "DEVICES",
    );

  const load =
    useCallback(
      async (
        manual = false,
      ) => {
        if (!accessToken) {
          setData(
            devicesFallback,
          );
          return;
        }

        manual
          ? setRefreshing(true)
          : setLoading(true);

        try {
          setData(
            await listDevices(
              accessToken,
            ),
          );
        } catch (error) {
          Alert.alert(
            t('m.myDevicesScreen.unableToLoadDevices'),
            error instanceof Error
              ? error.message
              : t('m.createAccountScreen.pleaseTryAgain'),
          );
        } finally {
          setLoading(false);
          setRefreshing(false);
        }
      },
      [accessToken],
    );

  useEffect(() => {
    void load();
  }, [load]);

  // R8.5: receiving a device. The invitation arrives as isavecloud://accept-transfer?secret=... (or is pasted into the modal); it is only kept in state.
  const [receiveOpen, setReceiveOpen] = useState(false);
  const [invitation, setInvitation] = useState<string | undefined>(undefined);
  // Device commands need a recent password check; on 403 STEP_UP_REQUIRED the person is asked once and the command is retried once.
  const {runWithStepUp, stepUpModalProps} = useStepUp(accessToken ?? "");
  useEffect(() => {
    const open = (url: string | null) => {
      if (url && /^isavecloud:\/\/accept-transfer\?/.test(url) && secretFromInvitation(url)) { setInvitation(url); setReceiveOpen(true); }
    };
    void Linking.getInitialURL().then(open).catch(() => undefined);
    const subscription = Linking.addEventListener('url', event => open(event.url));
    return () => subscription.remove();
  }, []);

  const handleAction =
    async (
      action: DeviceAction,
      device: MobileDevice,
    ) => {
      const currentDeviceBlocked =
        device.isCurrentInstallation &&
        [
          "LOCK",
          "LOST_MODE",
          "PLAY_ALARM",
        ].includes(action);

      if (currentDeviceBlocked) {
        Alert.alert(
          t('m.myDevicesScreen.actionUnavailable'),
          t('m.myDevicesScreen.remoteLockLostModeAnd'),
        );
        return;
      }

      if (!accessToken) {
        routeLocalAction(
          action,
          device,
        );
        return;
      }

      const token: string = accessToken;

      try {
        switch (action) {
          case "LOCATE":
            await runWithStepUp(() => requestDeviceLocation(token, device.id));

            Alert.alert(
              t('m.myDevicesScreen.locationRequested'),
              t('m.myDevicesScreen.isavecloudSentASecureLocation'),
            );
            return;

          case "LOCK":
            await runWithStepUp(() => requestRemoteLock(token, device.id));

            Alert.alert(
              t('m.myDevicesScreen.lockRequested'),
              t('m.myDevicesScreen.theCommandWasAcceptedAnd'),
            );
            return;

          case "LOST_MODE":
            await runWithStepUp(() => activateLostMode(token, device.id));

            Alert.alert(
              t('m.myDevicesScreen.lostModeActivated'),
              t('m.myDevicesScreen.recoveryTrackingAndProtectionWorkflows'),
            );
            return;

          case "PLAY_ALARM":
            await runWithStepUp(() => playDeviceAlarm(token, device.id));

            Alert.alert(
              t('m.myDevicesScreen.alarmRequested'),
              t('m.myDevicesScreen.theDeviceAlarmCommandWas'),
            );
            return;

          case "BACKUP":
            await runWithStepUp(() => requestDeviceBackup(token, device.id));

            Alert.alert(
              t('m.myDevicesScreen.backupRequested'),
              t('m.myDevicesScreen.theEncryptedBackupRequestWas'),
            );
            return;

          default:
            routeLocalAction(
              action,
              device,
            );
        }
      } catch (error) {
        // Cancelling the password prompt is a choice, not a failure.
        if (error instanceof Error && /cancelled/i.test(error.message)) return;
        let message = error instanceof Error ? error.message : t('m.createAccountScreen.pleaseTryAgain');
        if (error instanceof ApiError) {
          if (error.code === 'COMMAND_DELIVERY_UNAVAILABLE') message = 'The alarm is not available yet: alarm delivery has not been certified, so it is switched off for every account.';
          else if (error.code && COMMAND_REFUSALS[error.code]) message = COMMAND_REFUSALS[error.code] as string;
        }
        Alert.alert(t('m.myDevicesScreen.commandFailed'), message);
      }
    };

  const routeLocalAction =
    (
      action: DeviceAction,
      device: MobileDevice,
    ) => {
      // These three tiles have no screen in the app yet; say so instead of silently doing nothing.
      if (action === "OWNERSHIP" || action === "ENROLLMENT" || action === "NOTIFY") {
        Alert.alert(
          action === "OWNERSHIP" ? "Ownership" : action === "ENROLLMENT" ? "Enrollment" : "Notify",
          "This is not available in the mobile app yet. Use the web app to manage it.",
        );
        return;
      }

      const map: Partial<
        Record<
          DeviceAction,
          ScreenName
        >
      > = {
        OWNERSHIP:
          "OWNERSHIP",
        MAP:
          "MAP",
        LOCATE:
          "LOCATE",
        PROTECTION:
          "PROTECTION",
        ENROLLMENT:
          "ENROLLMENT",
        BACKUP:
          "BACKUP",
        NOTIFY:
          "NOTIFY",
        CASE:
          "CASE",
      };

      const screen =
        map[action];

      if (screen) {
        onNavigate?.(
          screen,
          device.id,
        );
      }
    };

  const changeTab =
    (tab: DevicesTab) => {
      setActiveTab(tab);

      if (
        tab !== "DEVICES"
      ) {
        onNavigate?.(tab);
      }
    };

  return (
    <View style={styles.root}>
      <LinearGradient
        colors={[
          devicesTheme.colors
            .background,
          devicesTheme.colors
            .backgroundDeep,
        ]}
        style={StyleSheet.absoluteFill}
      />

      <SafeAreaView
        style={styles.safe}
        edges={[
          "top",
          "left",
          "right",
        ]}
      >
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.content,
            {
              paddingBottom:
                24,
            },
          ]}
          refreshControl={
            <RefreshControl
              refreshing={
                refreshing
              }
              onRefresh={() =>
                void load(true)
              }
              tintColor={
                devicesTheme.colors
                  .primaryBright
              }
            />
          }
        >
          <View style={styles.headerRow}>
            <ISaveCloudCompactLogo />

            <Pressable
              style={styles.bell}
              onPress={() =>
                onNavigate?.(
                  "MORE",
                )
              }
            >
              <Ionicons
                name="notifications-outline"
                size={24}
                color={
                  devicesTheme.colors
                    .textPrimary
                }
              />

              <View style={styles.badge}>
                <Text style={styles.badgeText}>
                  3
                </Text>
              </View>
            </Pressable>
          </View>

          <Text style={styles.heading}>
            {t('nav.devices')}
          </Text>

          <Text style={styles.subtitle}>
            {t('m.dashboardScreen.locateLockRecoverAndProtect')}
          </Text>

          <View style={styles.summaryRow}>
            <DeviceSummaryTile
              icon="phone-portrait"
              value={String(
                data.counts.total,
              )}
              label={t('web.devices.totalDevices')}
            />

            <DeviceSummaryTile
              icon="ellipse"
              value={String(
                data.counts.online,
              )}
              label={t('web.dashboard.online')}
              indicatorColor={
                devicesTheme.colors
                  .success
              }
            />

            <DeviceSummaryTile
              icon="ellipse"
              value={String(
                data.counts.offline,
              )}
              label={t('web.dashboard.offline')}
              indicatorColor={
                devicesTheme.colors
                  .textMuted
              }
            />

            <DeviceSummaryTile
              icon="refresh"
              variant="action"
              value="Refresh"
              onPress={() =>
                void load(true)
              }
            />
          </View>

          {data.devices.length ===
          0 ? (
            <View style={styles.emptyState}>
              <Ionicons
                name="phone-portrait-outline"
                size={52}
                color={
                  devicesTheme.colors
                    .primaryBright
                }
              />

              <Text style={styles.emptyTitle}>
                {t('m.myDevicesScreen.noDevicesRegistered')}
              </Text>

              <Text style={styles.emptyText}>
                {t('m.myDevicesScreen.registerThisPhoneOrPair')}
              </Text>
            </View>
          ) : (
            <View style={styles.list}>
              {data.devices.map(
                (device) => (
                  <DeviceCard
                    key={device.id}
                    device={device}
                    onAction={
                      handleAction
                    }
                  />
                ),
              )}
            </View>
          )}

          <Pressable
            onPress={() =>
              onNavigate?.(
                "REGISTER_DEVICE",
              )
            }
            style={({ pressed }) => [
              styles.addPanel,
              pressed &&
                styles.pressed,
            ]}
          >
            <View style={styles.addIcon}>
              <Ionicons
                name="add"
                size={34}
                color={
                  devicesTheme.colors
                    .primaryBright
                }
              />
            </View>

            <View style={styles.addCopy}>
              <Text style={styles.addTitle}>
                {t('web.advanced.addNewDevice')}
              </Text>

              <Text style={styles.addSubtitle}>
                {t('m.myDevicesScreen.registerAnotherDeviceToProtect')}
              </Text>
            </View>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            onPress={() => { setInvitation(undefined); setReceiveOpen(true); }}
            style={{alignSelf: 'center', paddingVertical: 14}}
          >
            <Text style={{color: devicesTheme.colors.primaryBright, fontWeight: '700'}}>Have a transfer invitation?</Text>
          </Pressable>
        </ScrollView>
        <DeviceTransferModal visible={receiveOpen} mode="receive" invitation={invitation} onClose={() => { setReceiveOpen(false); setInvitation(undefined); }} />
        <StepUpPasswordModal {...stepUpModalProps} />

        <Pressable
          onPress={() =>
            onNavigate?.(
              "REGISTER_DEVICE",
            )
          }
          style={({ pressed }) => [
            styles.floatingButton,
            {
              bottom:
                Math.max(
                  insets.bottom,
                  8,
                ) + 92,
            },
            pressed &&
              styles.pressed,
          ]}
        >
          <Ionicons
            name="add"
            size={38}
            color="#FFFFFF"
          />
        </Pressable>

        <View
          style={[
            styles.bottomDock,
            {
              paddingBottom:
                Math.max(
                  insets.bottom,
                  8,
                ),
            },
          ]}
        >
          <DevicesBottomNavigation
            activeTab={
              activeTab
            }
            onChange={
              changeTab
            }
          />
        </View>

        {loading ? (
          <View style={styles.loading}>
            <ActivityIndicator
              size="large"
              color={
                devicesTheme.colors
                  .primaryBright
              }
            />
          </View>
        ) : null}
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },

  safe: {
    flex: 1,
  },

  content: {
    paddingHorizontal: 14,
    paddingTop: 4,
    gap: 12,
  },

  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent:
      "space-between",
  },

  bell: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor:
      devicesTheme.colors.border,
    backgroundColor:
      devicesTheme.colors.surface,
  },

  badge: {
    position: "absolute",
    right: -2,
    top: -3,
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor:
      devicesTheme.colors.danger,
  },

  badgeText: {
    color:
      devicesTheme.colors.textPrimary,
    fontSize: 11,
    fontWeight: "900",
  },

  heading: {
    marginTop: 4,
    color:
      devicesTheme.colors.textPrimary,
    fontSize: 26,
    fontWeight: "900",
    letterSpacing: -0.5,
  },

  subtitle: {
    marginTop: -6,
    color:
      devicesTheme.colors.textSecondary,
    fontSize: 14,
    lineHeight: 19,
  },

  summaryRow: {
    flexDirection: "row",
    gap: 6,
  },

  list: {
    gap: 10,
  },

  emptyState: {
    minHeight: 170,
    alignItems: "center",
    justifyContent: "center",
    borderRadius:
      devicesTheme.radius.large,
    borderWidth: 1,
    borderColor:
      devicesTheme.colors.border,
    backgroundColor:
      devicesTheme.colors.surface,
  },

  emptyTitle: {
    marginTop: 16,
    color:
      devicesTheme.colors.textPrimary,
    fontSize: 20,
    fontWeight: "900",
  },

  emptyText: {
    maxWidth: 280,
    marginTop: 8,
    color:
      devicesTheme.colors.textSecondary,
    fontSize: 14,
    lineHeight: 21,
    textAlign: "center",
  },

  addPanel: {
    minHeight: 72,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    borderRadius:
      devicesTheme.radius.large,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor:
      devicesTheme.colors.primary,
    backgroundColor:
      devicesTheme.colors.surface,
  },

  addIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor:
      devicesTheme.colors
        .primaryMuted,
  },

  addCopy: {
    flex: 1,
    marginLeft: 16,
  },

  addTitle: {
    color:
      devicesTheme.colors.primaryBright,
    fontSize: 16,
    fontWeight: "900",
  },

  addSubtitle: {
    marginTop: 6,
    color:
      devicesTheme.colors.textSecondary,
    fontSize: 13,
  },

  floatingButton: {
    position: "absolute",
    right: 26,
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor:
      devicesTheme.colors.primary,
    shadowColor:
      devicesTheme.colors.primary,
    shadowOpacity: 0.5,
    shadowRadius: 18,
    shadowOffset: {
      width: 0,
      height: 9,
    },
    elevation: 12,
  },

  pressed: {
    opacity: 0.76,
    transform: [
      {
        scale: 0.98,
      },
    ],
  },

  // In normal flow (not absolute) so the nav is always docked to the bottom edge
  // and the scrolling content ends above it instead of sliding underneath.
  bottomDock: {
    backgroundColor: devicesTheme.colors.backgroundDeep,
    borderTopColor: devicesTheme.colors.border,
    borderTopWidth: 1,
    paddingHorizontal: 12,
    paddingTop: 4,
  },

  loading: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor:
      "rgba(2, 11, 22, 0.48)",
  },
});
