import React, {
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  ActivityIndicator,
  Alert,
  Dimensions,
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
import {IndustrialLogo} from "../components/industrial/IndustrialLogo";

import {
  colors,
} from "../theme/dashboard.theme";
import {
  dashboardFallback,
  loadDashboard,
} from "../services/dashboard.service";
import type {
  DashboardActivity,
  DashboardData,
  DashboardDevice,
  DashboardTab,
} from "../types/dashboard.types";
import {useI18n} from '../i18n/I18nProvider';

type ScreenName =
  | "DASHBOARD"
  | "DEVICES"
  | "RECOVERY"
  | "LOCATE"
  | "LOST_MODE"
  | "BACKUP"
  | "REGISTER_DEVICE"
  | "REPORT"
  | "SUPPORT"
  | "SECURITY"
  | "ACTIVITY"
  | "FAMILY"
  | "MORE";

type Props = {
  accessToken?: string | null;
  initialUserName?: string;
  initialPlanName?: string;
  onNavigate?: (
    screen: ScreenName,
  ) => void;
};

export function DashboardScreen({
  accessToken,
  initialUserName,
  initialPlanName,
  onNavigate,
}: Props) {
  const {t} = useI18n();
  const insets =
    useSafeAreaInsets();

  const [data, setData] =
    useState<DashboardData>(
      {
        ...dashboardFallback,
        userName: initialUserName || dashboardFallback.userName,
        planName: initialPlanName || dashboardFallback.planName,
      },
    );

  const [loading, setLoading] =
    useState(false);

  const [refreshing, setRefreshing] =
    useState(false);

  const [activeTab, setActiveTab] =
    useState<DashboardTab>(
      "DASHBOARD",
    );

  const compact =
    Dimensions.get("window").width <
    390;

  const refresh =
    useCallback(
      async (
        manual = false,
      ) => {
        if (!accessToken) {
          setData(
            dashboardFallback,
          );
          return;
        }

        manual
          ? setRefreshing(true)
          : setLoading(true);

        try {
          const next = await loadDashboard(accessToken);
          setData({
            ...next,
            userName: initialUserName || next.userName,
            planName: initialPlanName || next.planName,
          });
        } catch (error) {
          Alert.alert(
            t('m.dashboardScreen.dashboardUnavailable'),
            error instanceof Error
              ? error.message
              : t('m.createAccountScreen.pleaseTryAgain'),
          );
        } finally {
          setLoading(false);
          setRefreshing(false);
        }
      },
      [accessToken, initialPlanName, initialUserName],
    );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const quickActions =
    useMemo(
      () => [
        {
          icon: "location",
          title: t('web.deviceListPanel.locate'),
          subtitle: t('web.dashboard.device'),
          color: colors.primaryBright,
          bg: "#0E2A53",
          screen: "LOCATE",
        },
        {
          icon: "lock-closed",
          title: t('web.deviceListPanel.lostMode'),
          subtitle: t('m.dashboardScreen.activate'),
          color: colors.orange,
          bg: "#332116",
          screen: "LOST_MODE",
        },
        {
          icon: "cloud-upload",
          title: t('web.backendControls.backup'),
          subtitle: t('m.dashboardScreen.now'),
          color: colors.success,
          bg: "#0A3027",
          screen: "BACKUP",
        },
        {
          icon: "phone-portrait",
          title: t('web.registerDeviceModal.register'),
          subtitle: t('web.dashboard.device'),
          color: colors.purple,
          bg: "#27173A",
          screen: "REGISTER_DEVICE",
        },
        {
          icon: "document-text",
          title: t('m.deviceListScreen.report'),
          subtitle: t('m.dashboardScreen.issue'),
          color: colors.cyan,
          bg: "#07303A",
          screen: "REPORT",
        },
        {
          icon: "headset",
          title: t('nav.support'),
          subtitle: t('web.login.helpCenter'),
          color: colors.primaryBright,
          bg: "#10274C",
          screen: "SUPPORT",
        },
      ] as const,
      [],
    );

  const changeTab =
    (tab: DashboardTab) => {
      setActiveTab(tab);

      const map: Partial<
        Record<
          DashboardTab,
          ScreenName
        >
      > = {
        DEVICES: "DEVICES",
        RECOVERY: "RECOVERY",
        FAMILY: "FAMILY",
        MORE: "MORE",
      };

      const screen = map[tab];

      if (screen) {
        onNavigate?.(screen);
      }
    };

  return (
    <View style={styles.root}>
      <LinearGradient
        colors={[
          colors.background,
          colors.backgroundDeep,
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
              refreshing={refreshing}
              onRefresh={() =>
                void refresh(true)
              }
              tintColor={
                colors.primaryBright
              }
            />
          }
        >
          <Hero
            userName={data.userName}
            notificationCount={
              data.unreadNotifications
            }
            onNotifications={() =>
              onNavigate?.("ACTIVITY")
            }
          />

          <View
            style={[
              styles.statusRow,
              compact &&
                styles.statusWrap,
            ]}
          >
            <StatusChip
              icon="shield-checkmark"
              title={t('web.advanced.protected')}
              subtitle={t('web.dashboard.allSystemsSecure')}
              color={colors.success}
              background={
                colors.successSoft
              }
            />

            <StatusChip
              icon="cloud-upload"
              title={t('m.activityScreen.synced')}
              subtitle={
                data.syncedLabel
              }
              color={
                colors.primaryBright
              }
              background="#0C2955"
            />

            <StatusChip
              icon="ribbon"
              title={t('web.advanced.plan')}
              subtitle={
                data.planName
              }
              color={colors.purple}
              background="#26153A"
            />
          </View>

          <Card>
            <View style={styles.cardHeader}>
              <Text style={styles.cardTitle}>
                {t('m.recoveryScoreCard.recoveryReadiness')}
              </Text>

              <Ionicons
                name="chevron-forward"
                size={22}
                color={colors.textMuted}
              />
            </View>

            <View
              style={[
                styles.readinessBody,
                compact &&
                  styles.readinessCompact,
              ]}
            >
              <CircularProgress
                value={
                  data.recoveryReadiness
                    .score
                }
                label={
                  data.recoveryReadiness
                    .label
                }
                size={
                  compact
                    ? 126
                    : 150
                }
              />

              <View style={styles.checklist}>
                <Text style={styles.checklistTitle}>
                  {t('m.recoveryScoreCard.addMoreProtectionLayers')}
                </Text>

                {data.recoveryReadiness.items.map(
                  (item) => (
                    <View
                      key={item.id}
                      style={styles.checkRow}
                    >
                      <Ionicons
                        name={
                          item.complete
                            ? "checkmark-circle"
                            : "alert-circle-outline"
                        }
                        size={20}
                        color={
                          item.complete
                            ? colors.success
                            : colors.warning
                        }
                      />

                      <Text style={styles.checkText}>
                        {item.label}
                      </Text>
                    </View>
                  ),
                )}
              </View>
            </View>
          </Card>

          <Card>
            <Text style={styles.cardTitle}>
              {t('web.dashboard.quickActions')}
            </Text>

            <View style={styles.quickRow}>
              {quickActions.map(
                (action) => (
                  <QuickAction
                    key={action.screen}
                    {...action}
                    onPress={() =>
                      onNavigate?.(
                        action.screen,
                      )
                    }
                  />
                ),
              )}
            </View>
          </Card>

          <View style={styles.deviceSection}>
            {data.primaryDevice ? (
              <DeviceCard
                device={
                  data.primaryDevice
                }
                onPress={() =>
                  onNavigate?.(
                    "DEVICES",
                  )
                }
              />
            ) : (
              <EmptyDevice
                onPress={() =>
                  onNavigate?.(
                    "REGISTER_DEVICE",
                  )
                }
              />
            )}
          </View>

          <View style={styles.metricGrid}>
            <MetricCard
              icon="phone-portrait"
              title={t('web.userProfileDropdown.devices')}
              value={String(
                data.summary
                  .onlineDevices,
              )}
              subtitle={`${data.summary.totalDevices} total devices`}
              color={
                colors.primaryBright
              }
              background="#0C2955"
            />

            <MetricCard
              icon="cloud"
              title={t('web.backup.storage')}
              value={`${data.summary.storageUsedGb.toFixed(
                1,
              )} GB`}
              subtitle={`of ${data.summary.storageTotalGb.toFixed(
                0,
              )} GB`}
              color={
                colors.primaryBright
              }
              background="#0C2955"
            />

            <MetricCard
              icon="people"
              title={t('web.caseOverview.trustedContacts')}
              value={String(
                data.summary
                  .trustedContacts,
              )}
              subtitle={t('m.dashboardScreen.contactsAdded')}
              color={colors.orange}
              background="#332116"
            />

            <MetricCard
              icon="shield-checkmark"
              title={t('web.settings.securityScore')}
              value={`${data.summary.securityScore}/100`}
              subtitle={t('web.dashboard.excellent')}
              color={colors.success}
              background={
                colors.successSoft
              }
            />

            <MetricCard
              icon="sync"
              title={t('m.dashboardScreen.lastSync')}
              value={
                data.summary
                  .lastSyncLabel
              }
              subtitle={t('m.dashboardScreen.allGood')}
              color={colors.cyan}
              background="#07303A"
            />
          </View>

          <SecurityAlert
            count={
              data.securityAlerts.count
            }
            message={
              data.securityAlerts
                .message
            }
            onPress={() =>
              onNavigate?.(
                "SECURITY",
              )
            }
          />

          <ActivityList
            items={
              data.recentActivity
            }
            onPress={() =>
              onNavigate?.(
                "ACTIVITY",
              )
            }
          />

          {loading ? (
            <View style={styles.loading}>
              <ActivityIndicator
                color={
                  colors.primaryBright
                }
              />
            </View>
          ) : null}
        </ScrollView>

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
          <BottomNavigation
            active={activeTab}
            onChange={changeTab}
          />
        </View>
      </SafeAreaView>
    </View>
  );
}

function firstNameOf(fullName: string): string {
  const first = fullName.trim().split(/\s+/)[0] || fullName;
  return first.charAt(0).toUpperCase() + first.slice(1);
}

function Hero({
  userName,
  notificationCount,
  onNotifications,
}: {
  userName: string;
  notificationCount: number;
  onNotifications: () => void;
}) {
  const {t} = useI18n();
  return (
    <View style={styles.hero}>
      <View style={styles.heroCopy}>
        <Logo />

        <Text style={styles.tagline}>
          {t('sidebar.tagline')}
        </Text>

        <Text style={styles.greeting}>
          {t('m.dashboardScreen.hello2')} {firstNameOf(userName)} 👋
        </Text>

        <Text style={styles.heroSubtitle}>
          {t('m.dashboardScreen.yourDevicesAndDataAre')}
        </Text>
      </View>

      <View style={styles.heroArt}>
        <LinearGradient
          colors={[
            "#2A62FF",
            "#4A29CE",
          ]}
          style={styles.heroShield}
        >
          <Ionicons
            name="shield-checkmark"
            size={44}
            color="#8DDFFF"
          />
        </LinearGradient>

        <Pressable
          style={styles.notification}
          onPress={
            onNotifications
          }
        >
          <Ionicons
            name="notifications-outline"
            size={24}
            color={colors.text}
          />

          {notificationCount > 0 ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>
                {notificationCount}
              </Text>
            </View>
          ) : null}
        </Pressable>
      </View>
    </View>
  );
}

function Logo() {
  return <IndustrialLogo />;
}

function CircularProgress({
  value,
  label,
  size,
}: {
  value: number;
  label: string;
  size: number;
}) {
  const normalized =
    Math.max(
      0,
      Math.min(100, value),
    );
  return (
    <View
      style={{
        width: size,
        height: size,
      }}
    >
      <View style={[styles.progressRing, {width: size, height: size, borderRadius: size / 2}]} />

      <View style={styles.progressCenter}>
        <Text style={styles.progressValue}>
          {normalized}%
        </Text>

        <Text style={styles.progressLabel}>
          {label}
        </Text>
      </View>
    </View>
  );
}

function Card({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <View style={styles.card}>
      {children}
    </View>
  );
}

function StatusChip({
  icon,
  title,
  subtitle,
  color,
  background,
}: {
  icon:
    keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle: string;
  color: string;
  background: string;
}) {
  return (
    <View style={styles.statusChip}>
      <View
        style={[
          styles.statusIcon,
          {
            backgroundColor:
              background,
          },
        ]}
      >
        <Ionicons
          name={icon}
          size={20}
          color={color}
        />
      </View>

      <Text
        style={styles.statusTitle}
        numberOfLines={1}
      >
        {title}
      </Text>

      <Text
        style={styles.statusSubtitle}
        numberOfLines={2}
      >
        {subtitle}
      </Text>
    </View>
  );
}

function QuickAction({
  icon,
  title,
  subtitle,
  color,
  bg,
  onPress,
}: {
  icon:
    keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle: string;
  color: string;
  bg: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.quickItem,
        pressed &&
          styles.pressed,
      ]}
    >
      <View
        style={[
          styles.quickIcon,
          {
            backgroundColor: bg,
          },
        ]}
      >
        <Ionicons
          name={icon}
          size={28}
          color={color}
        />
      </View>

      <Text style={styles.quickTitle}>
        {title}
      </Text>

      <Text style={styles.quickSubtitle}>
        {subtitle}
      </Text>
    </Pressable>
  );
}

function DeviceCard({
  device,
  onPress,
}: {
  device: DashboardDevice;
  onPress: () => void;
}) {
  const {t} = useI18n();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.deviceCard,
        pressed &&
          styles.pressed,
      ]}
    >
      <View style={styles.cardHeader}>
        <Text
          style={[
            styles.cardTitle,
            styles.cardTitleCompact,
          ]}
          numberOfLines={1}
        >
          {t('nav.devices')}
        </Text>

        <Text style={styles.link}>
          {t('web.activity.viewAll')}
        </Text>
      </View>

      <View style={styles.deviceRow}>
        <View style={styles.phoneTile}>
          <Ionicons
            name="phone-portrait"
            size={44}
            color={
              colors.primaryBright
            }
          />

          <View
            style={[
              styles.onlineDot,
              {
                backgroundColor:
                  device.online
                    ? colors.success
                    : colors.danger,
              },
            ]}
          />
        </View>

        <View style={styles.deviceCopy}>
          <Text style={styles.deviceName}>
            {device.name}
          </Text>

          <Text style={styles.deviceMeta}>
            {device.online
              ? t('web.dashboard.online')
              : t('web.dashboard.offline')}
            {device.network
              ? `  •  ${device.network}`
              : ""}
            {device.batteryLevel != null
              ? `  •  ${device.batteryLevel}%`
              : ""}
          </Text>

          <Text style={styles.lastSeen}>
            {t('m.dashboardScreen.lastSeen')}{" "}
            {device.lastSeenLabel}
          </Text>
        </View>

        <View style={styles.healthPill}>
          <Text style={styles.healthText}>
            {device.healthy
              ? t('web.deviceAgentHealth.healthy')
              : t('m.dashboardScreen.attention')}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}

function EmptyDevice({
  onPress,
}: {
  onPress: () => void;
}) {
  const {t} = useI18n();
  return (
    <Pressable
      onPress={onPress}
      style={styles.emptyDevice}
    >
      <Ionicons
        name="phone-portrait-outline"
        size={38}
        color={
          colors.primaryBright
        }
      />

      <Text style={styles.emptyTitle}>
        {t('m.dashboardScreen.noDeviceRegistered')}
      </Text>

      <Text style={styles.link}>
        {t('nav.registerDevice')}
      </Text>
    </Pressable>
  );
}

function MetricCard({
  icon,
  title,
  value,
  subtitle,
  color,
  background,
}: {
  icon:
    keyof typeof Ionicons.glyphMap;
  title: string;
  value: string;
  subtitle: string;
  color: string;
  background: string;
}) {
  return (
    <View style={styles.metricCard}>
      <View style={styles.metricHeader}>
        <View
          style={[
            styles.metricIcon,
            {
              backgroundColor:
                background,
            },
          ]}
        >
          <Ionicons
            name={icon}
            size={19}
            color={color}
          />
        </View>

        <Text
          style={styles.metricTitle}
          numberOfLines={2}
        >
          {title}
        </Text>
      </View>

      <Text
        style={styles.metricValue}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {value}
      </Text>

      <Text
        style={styles.metricSubtitle}
        numberOfLines={1}
      >
        {subtitle}
      </Text>
    </View>
  );
}

function SecurityAlert({
  count,
  message,
  onPress,
}: {
  count: number;
  message: string;
  onPress: () => void;
}) {
  const {t} = useI18n();
  const safe = count === 0;

  return (
    <Pressable
      onPress={onPress}
      style={styles.alertCard}
    >
      <View
        style={[
          styles.alertIcon,
          {
            backgroundColor:
              safe
                ? colors.successSoft
                : "#3A1114",
          },
        ]}
      >
        <Ionicons
          name={
            safe
              ? "shield-checkmark"
              : "warning"
          }
          size={30}
          color={
            safe
              ? colors.success
              : colors.danger
          }
        />
      </View>

      <View style={styles.alertCopy}>
        <Text style={styles.alertTitle}>
          {safe
            ? t('m.dashboardScreen.noSecurityAlerts')
            : `${count} security alerts`}
        </Text>

        <Text style={styles.alertMessage}>
          {message}
        </Text>
      </View>

      <Text style={styles.link}>
        {t('web.activity.viewAll')}
      </Text>
    </Pressable>
  );
}

function ActivityList({
  items,
  onPress,
}: {
  items: DashboardActivity[];
  onPress: () => void;
}) {
  const {t} = useI18n();
  return (
    <Pressable
      onPress={onPress}
      style={styles.activityCard}
    >
      <View style={styles.cardHeader}>
        <Text style={styles.cardTitle}>
          {t('web.activity.recentActivity')}
        </Text>

        <Text style={styles.link}>
          {t('web.activity.viewAll')}
        </Text>
      </View>

      {items.map(
        (item, index) => (
          <View
            key={item.id}
            style={[
              styles.activityRow,
              index <
              items.length - 1
                ? styles.activityBorder
                : null,
            ]}
          >
            <View style={styles.activityIcon}>
              <Ionicons
                name={
                  item.type ===
                  "SIGN_IN"
                    ? "shield-checkmark"
                    : "phone-portrait"
                }
                size={20}
                color={
                  item.type ===
                  "SIGN_IN"
                    ? colors.success
                    : colors.primaryBright
                }
              />
            </View>

            <View style={styles.activityCopy}>
              <Text style={styles.activityTitle}>
                {item.title}
              </Text>

              <Text style={styles.activitySubtitle}>
                {item.subtitle}
              </Text>
            </View>

            <Text style={styles.activityTime}>
              {item.timeLabel}
            </Text>
          </View>
        ),
      )}
    </Pressable>
  );
}

function BottomNavigation({
  active,
  onChange,
}: {
  active: DashboardTab;
  onChange: (
    tab: DashboardTab,
  ) => void;
}) {
  const {t} = useI18n();
  const tabs: Array<{
    id: DashboardTab;
    icon:
      keyof typeof Ionicons.glyphMap;
    label: string;
  }> = [
    {
      id: "DASHBOARD",
      icon: "home",
      label: t('nav.dashboard'),
    },
    {
      id: "DEVICES",
      icon:
        "phone-portrait-outline",
      label: t('web.userProfileDropdown.devices'),
    },
    {
      id: "RECOVERY",
      icon: "locate-outline",
      label: t('m.dashboardScreen.recovery'),
    },
    {
      id: "FAMILY",
      icon: "people-outline",
      label: t('nav.family'),
    },
    {
      id: "MORE",
      icon: "menu-outline",
      label: t('web.deviceMoreMenu.more'),
    },
  ];

  return (
    <View style={styles.nav}>
      {tabs.map((tab) => {
        const selected =
          tab.id === active;

        return (
          <Pressable
            key={tab.id}
            onPress={() =>
              onChange(tab.id)
            }
            style={[
              styles.navItem,
              selected &&
                styles.navItemActive,
            ]}
          >
            <Ionicons
              name={tab.icon}
              size={25}
              color={
                selected
                  ? colors.primaryBright
                  : colors.textMuted
              }
            />

            <Text
              style={[
                styles.navLabel,
                selected &&
                  styles.navLabelActive,
              ]}
            >
              {tab.label}
            </Text>
          </Pressable>
        );
      })}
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
    paddingHorizontal: 18,
    paddingTop: 8,
    gap: 16,
  },

  pressed: {
    opacity: 0.72,
    transform: [
      {
        scale: 0.98,
      },
    ],
  },

  hero: {
    minHeight: 170,
    flexDirection: "row",
  },

  heroCopy: {
    flex: 1,
    paddingTop: 12,
  },

  logoRow: {
    flexDirection: "row",
    alignItems: "center",
  },

  wordmark: {
    marginLeft: 9,
    color: colors.text,
    fontSize: 32,
    fontWeight: "900",
    letterSpacing: -1.2,
  },

  wordmarkBlue: {
    color: colors.primaryBright,
  },

  tagline: {
    marginTop: 8,
    color: colors.textSecondary,
    fontSize: 15,
    fontWeight: "600",
  },

  greeting: {
    marginTop: 14,
    color: colors.text,
    fontSize: 24,
    fontWeight: "900",
    letterSpacing: -0.5,
  },

  heroSubtitle: {
    marginTop: 8,
    color: colors.textSecondary,
    fontSize: 15,
  },

  heroArt: {
    width: 104,
    alignItems: "center",
    // Below the absolutely-positioned bell so the two never overlap.
    justifyContent: "flex-end",
  },

  heroShield: {
    width: 92,
    height: 92,
    borderRadius: 46,
    alignItems: "center",
    justifyContent: "center",
    shadowColor:
      colors.primaryBright,
    shadowOpacity: 0.55,
    shadowRadius: 26,
    shadowOffset: {
      width: 0,
      height: 12,
    },
    elevation: 12,
  },

  notification: {
    position: "absolute",
    top: 10,
    right: 0,
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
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
    backgroundColor: colors.danger,
  },

  badgeText: {
    color: colors.text,
    fontSize: 11,
    fontWeight: "900",
  },

  statusRow: {
    flexDirection: "row",
    gap: 10,
  },

  statusWrap: {
    flexWrap: "wrap",
  },

  statusChip: {
    flex: 1,
    minHeight: 96,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },

  statusIcon: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },

  statusTitle: {
    marginTop: 10,
    color: colors.text,
    fontSize: 13,
    fontWeight: "800",
  },

  statusSubtitle: {
    marginTop: 4,
    color: colors.textSecondary,
    fontSize: 11,
  },

  card: {
    padding: 18,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },

  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },

  cardTitle: {
    color: colors.text,
    fontSize: 19,
    fontWeight: "900",
  },

  cardTitleCompact: {
    flexShrink: 1,
    fontSize: 16,
  },

  readinessBody: {
    marginTop: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 20,
  },

  readinessCompact: {
    flexDirection: "column",
    alignItems: "flex-start",
  },

  progressCenter: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
  },

  progressRing: {
    borderColor: colors.warning,
    borderWidth: 11,
    position: "absolute",
    shadowColor: colors.warning,
    shadowOpacity: 0.55,
    shadowRadius: 12,
  },

  progressValue: {
    color: colors.text,
    fontSize: 33,
    fontWeight: "900",
  },

  progressLabel: {
    marginTop: 2,
    color: colors.warning,
    fontSize: 12,
    fontWeight: "800",
  },

  checklist: {
    flex: 1,
  },

  checklistTitle: {
    marginBottom: 12,
    color: colors.textSecondary,
    fontSize: 14,
  },

  checkRow: {
    minHeight: 34,
    flexDirection: "row",
    alignItems: "center",
  },

  checkText: {
    marginLeft: 9,
    color: colors.textSecondary,
    fontSize: 14,
  },

  quickRow: {
    marginTop: 18,
    flexDirection: "row",
    justifyContent: "space-between",
  },

  quickItem: {
    width: "16.66%",
    alignItems: "center",
  },

  quickIcon: {
    width: 58,
    height: 58,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.border,
  },

  quickTitle: {
    marginTop: 9,
    color: colors.text,
    fontSize: 12,
    fontWeight: "800",
    textAlign: "center",
  },

  quickSubtitle: {
    marginTop: 2,
    color: colors.textMuted,
    fontSize: 10,
    textAlign: "center",
  },

  deviceSection: {
    gap: 12,
  },

  deviceCard: {
    flex: 1,
    padding: 18,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },

  deviceRow: {
    marginTop: 18,
    flexDirection: "row",
    alignItems: "center",
  },

  phoneTile: {
    width: 70,
    height: 92,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor:
      colors.backgroundDeep,
  },

  onlineDot: {
    position: "absolute",
    right: 4,
    bottom: 6,
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: colors.surface,
  },

  deviceCopy: {
    flex: 1,
    marginLeft: 15,
  },

  deviceName: {
    color: colors.text,
    fontSize: 18,
    fontWeight: "900",
  },

  deviceMeta: {
    marginTop: 6,
    color: colors.textSecondary,
    fontSize: 13,
  },

  lastSeen: {
    marginTop: 8,
    color: colors.primaryBright,
    fontSize: 13,
  },

  healthPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.success,
  },

  healthText: {
    color: colors.success,
    fontSize: 12,
    fontWeight: "900",
  },

  emptyDevice: {
    flex: 1,
    minHeight: 172,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },

  emptyTitle: {
    marginTop: 10,
    color: colors.text,
    fontWeight: "900",
  },

  link: {
    color: colors.primaryBright,
    fontSize: 13,
    fontWeight: "800",
  },

  metricGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },

  metricCard: {
    width: "48%",
    flexGrow: 1,
    minHeight: 132,
    padding: 16,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },

  metricHeader: {
    flexDirection: "row",
    alignItems: "center",
  },

  metricIcon: {
    width: 32,
    height: 32,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },

  metricTitle: {
    flexShrink: 1,
    marginLeft: 8,
    color: colors.textSecondary,
    fontSize: 13,
    fontWeight: "700",
  },

  metricValue: {
    marginTop: 15,
    color: colors.text,
    fontSize: 24,
    fontWeight: "900",
  },

  metricSubtitle: {
    marginTop: 5,
    color: colors.textSecondary,
    fontSize: 12,
  },

  alertCard: {
    minHeight: 94,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 18,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },

  alertIcon: {
    width: 48,
    height: 48,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },

  alertCopy: {
    flex: 1,
    marginLeft: 14,
  },

  alertTitle: {
    color: colors.text,
    fontSize: 15,
    fontWeight: "900",
  },

  alertMessage: {
    marginTop: 5,
    color: colors.textSecondary,
    fontSize: 13,
  },

  activityCard: {
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 8,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },

  activityRow: {
    minHeight: 72,
    flexDirection: "row",
    alignItems: "center",
  },

  activityBorder: {
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },

  activityIcon: {
    width: 40,
    height: 40,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor:
      colors.backgroundDeep,
  },

  activityCopy: {
    flex: 1,
    marginLeft: 12,
  },

  activityTitle: {
    color: colors.text,
    fontSize: 14,
    fontWeight: "800",
  },

  activitySubtitle: {
    marginTop: 4,
    color: colors.textSecondary,
    fontSize: 12,
  },

  activityTime: {
    color: colors.textSecondary,
    fontSize: 12,
  },

  loading: {
    position: "absolute",
    top: 16,
    right: 16,
  },

  // In normal flow (not absolute) so the nav is always docked to the bottom edge
  // and the scrolling content ends above it instead of sliding underneath.
  bottomDock: {
    backgroundColor: colors.backgroundDeep,
    borderTopColor: colors.border,
    borderTopWidth: 1,
    paddingHorizontal: 12,
    paddingTop: 8,
  },

  nav: {
    flexDirection: "row",
    paddingHorizontal: 10,
    paddingTop: 8,
    paddingBottom: 10,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },

  navItem: {
    flex: 1,
    minHeight: 66,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 16,
  },

  navItemActive: {
    backgroundColor:
      colors.primaryMuted,
  },

  navLabel: {
    marginTop: 5,
    color: colors.textMuted,
    fontSize: 10,
    fontWeight: "700",
  },

  navLabelActive: {
    color: colors.primaryBright,
  },
});
