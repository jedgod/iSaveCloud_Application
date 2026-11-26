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
  DevicesResponse,
} from "../types/devices.types";
import {
  devicesFallback,
  listDevices,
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
  useEffect(() => {
    const open = (url: string | null) => {
      if (url && /^isavecloud:\/\/accept-transfer\?/.test(url) && secretFromInvitation(url)) { setInvitation(url); setReceiveOpen(true); }
    };
    void Linking.getInitialURL().then(open).catch(() => undefined);
    const subscription = Linking.addEventListener('url', event => open(event.url));
    return () => subscription.remove();
  }, []);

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
            Register your devices and see their status. Locate, lock, backup and the rest are in Recovery.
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
            style={{alignSelf: 'center', paddingVertical: 4}}
          >
            <Text style={{color: devicesTheme.colors.primaryBright, fontWeight: '700'}}>Have a transfer invitation?</Text>
          </Pressable>
        </ScrollView>
        <DeviceTransferModal visible={receiveOpen} mode="receive" invitation={invitation} onClose={() => { setReceiveOpen(false); setInvitation(undefined); }} />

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
                ) + 72,
            },
            pressed &&
              styles.pressed,
          ]}
        >
          <Ionicons
            name="add"
            size={28}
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
    paddingHorizontal: 12,
    paddingTop: 2,
    gap: 8,
  },

  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent:
      "space-between",
  },

  bell: {
    width: 36,
    height: 36,
    borderRadius: 18,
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
    right: -3,
    top: -4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor:
      devicesTheme.colors.danger,
  },

  badgeText: {
    color:
      devicesTheme.colors.textPrimary,
    fontSize: 9,
    fontWeight: "900",
  },

  heading: {
    marginTop: 0,
    color:
      devicesTheme.colors.textPrimary,
    fontSize: 20,
    fontWeight: "900",
    letterSpacing: -0.3,
  },

  subtitle: {
    marginTop: -4,
    color:
      devicesTheme.colors.textSecondary,
    fontSize: 12,
    lineHeight: 16,
  },

  summaryRow: {
    flexDirection: "row",
    gap: 6,
  },

  list: {
    gap: 8,
  },

  emptyState: {
    minHeight: 110,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor:
      devicesTheme.colors.border,
    backgroundColor:
      devicesTheme.colors.surface,
    borderRadius: 14,
  },

  emptyTitle: {
    marginTop: 8,
    color:
      devicesTheme.colors.textPrimary,
    fontSize: 16,
    fontWeight: "900",
  },

  emptyText: {
    maxWidth: 280,
    marginTop: 4,
    color:
      devicesTheme.colors.textSecondary,
    fontSize: 12,
    lineHeight: 17,
    textAlign: "center",
  },

  addPanel: {
    minHeight: 52,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor:
      devicesTheme.colors.primary,
    backgroundColor:
      devicesTheme.colors.surface,
    borderRadius: 14,
  },

  addIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor:
      devicesTheme.colors
        .primaryMuted,
  },

  addCopy: {
    flex: 1,
    marginLeft: 10,
  },

  addTitle: {
    color:
      devicesTheme.colors.primaryBright,
    fontSize: 14,
    fontWeight: "900",
  },

  addSubtitle: {
    marginTop: 2,
    color:
      devicesTheme.colors.textSecondary,
    fontSize: 11,
  },

  floatingButton: {
    position: "absolute",
    right: 16,
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor:
      devicesTheme.colors.primary,
    shadowColor:
      devicesTheme.colors.primary,
    shadowOpacity: 0.5,
    shadowRadius: 8,
    shadowOffset: {
      width: 0,
      height: 9,
    },
    elevation: 5,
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
