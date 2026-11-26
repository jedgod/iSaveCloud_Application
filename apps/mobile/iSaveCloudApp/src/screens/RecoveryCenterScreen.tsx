import React, {
  useCallback,
  useEffect,
  useState,
} from "react";
import {
  ActivityIndicator,
  Alert,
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
  RecoveryCenterData,
} from "../types/recovery-center.types";
import {
  loadRecoveryCenter,
  recoveryFallback,
  refreshCurrentLocation,
} from "../services/recovery-center.service";
import {
  recoveryTheme,
} from "../theme/recovery.theme";
import {
  ISaveCloudRecoveryLogo,
} from "../components/recovery/ISaveCloudRecoveryLogo";
import {
  ActiveCaseSummary,
} from "../components/recovery/ActiveCaseSummary";
import {
  LiveLocationCard,
} from "../components/recovery/LiveLocationCard";
import {
  RecoveryCaseCard,
} from "../components/recovery/RecoveryCaseCard";
import {
  RecoveryBottomNavigation,
  type RecoveryTab,
} from "../components/recovery/RecoveryBottomNavigation";
import {useI18n} from '../i18n/I18nProvider';
import {DeviceTriggersPanel} from "../components/recovery/DeviceTriggersPanel";

type ScreenName =
  | "DASHBOARD"
  | "DEVICES"
  | "RECOVERY"
  | "FAMILY"
  | "MORE"
  | "RECOVERY_CASE"
  | "ALL_CASES"
  | "ACTIVITY"
  | "PROTECTION";

type Props = {
  accessToken?: string | null;
  onNavigate?: (
    screen: ScreenName,
    id?: string,
  ) => void;
};

export function RecoveryCenterScreen({
  accessToken,
  onNavigate,
}: Props) {
  const {t} = useI18n();
  const insets =
    useSafeAreaInsets();

  const [data, setData] =
    useState<RecoveryCenterData>(
      recoveryFallback,
    );

  const [loading, setLoading] =
    useState(false);

  const [refreshing, setRefreshing] =
    useState(false);

  const [activeTab, setActiveTab] =
    useState<RecoveryTab>(
      "RECOVERY",
    );

  const load =
    useCallback(
      async (
        manual = false,
      ) => {
        if (!accessToken) {
          setData(
            recoveryFallback,
          );
          return;
        }

        manual
          ? setRefreshing(true)
          : setLoading(true);

        try {
          setData(
            await loadRecoveryCenter(
              accessToken,
            ),
          );
        } catch (error) {
          Alert.alert(
            t('m.recoveryCenterScreen.unableToLoadRecoveryCenter'),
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

  async function handleRefreshLocation() {
    if (!accessToken) {
      Alert.alert(
        t('m.recoveryCenterScreen.locationUpdate'),
        t('m.recoveryCenterScreen.developmentFallbackModeIsActive'),
      );
      return;
    }

    try {
      await refreshCurrentLocation(
        accessToken,
        data.currentDevice.id,
      );

      await load(true);
    } catch (error) {
      Alert.alert(
        t('m.recoveryCenterScreen.locationUnavailable'),
        error instanceof Error
          ? error.message
          : t('m.createAccountScreen.pleaseTryAgain'),
      );
    }
  }

  const changeTab =
    (tab: RecoveryTab) => {
      setActiveTab(tab);

      if (
        tab !== "RECOVERY"
      ) {
        onNavigate?.(tab);
      }
    };

  return (
    <View style={styles.root}>
      <LinearGradient
        colors={[
          recoveryTheme.colors
            .background,
          recoveryTheme.colors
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
                recoveryTheme.colors
                  .primaryBright
              }
            />
          }
        >
          <View style={styles.headerRow}>
            <ISaveCloudRecoveryLogo />

            <Pressable
              style={styles.bell}
              onPress={() =>
                onNavigate?.(
                  "ACTIVITY",
                )
              }
            >
              <Ionicons
                name="notifications-outline"
                size={24}
                color={
                  recoveryTheme.colors
                    .textPrimary
                }
              />

              {data.unreadNotifications >
              0 ? (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>
                    {
                      data.unreadNotifications
                    }
                  </Text>
                </View>
              ) : null}
            </Pressable>
          </View>

          <Text style={styles.heading}>
            {t('web.recovery.recoveryCenter')}
          </Text>

          <Text style={styles.subtitle}>
            {t('m.dashboardScreen.casesLocationHistoryReportsEvidence')}
          </Text>

          <ActiveCaseSummary
            activeCase={
              data.activeCase
            }
            currentDeviceName={
              data.currentDevice
                .displayName
            }
          />

          <DeviceTriggersPanel
            accessToken={accessToken}
            activeCaseId={data.activeCase?.id}
            onProtection={() => onNavigate?.("PROTECTION")}
            onChanged={() => void load(true)}
          />

          <LiveLocationCard
            liveLocation={
              data.liveLocation
            }
            isCurrentInstallation={
              data.currentDevice
                .isCurrentInstallation
            }
 deviceId={data.currentDevice.id}
 accessToken={accessToken}
            onRefreshLocation={
              handleRefreshLocation
            }
          />

          <View style={styles.casesCard}>
            <View style={styles.casesHeader}>
              <Text style={styles.sectionTitle}>
                {t('m.dashboardScreen.activeCases')}
              </Text>

              <Pressable
                onPress={() =>
                  onNavigate?.(
                    "ALL_CASES",
                  )
                }
              >
                <Text style={styles.link}>
                  {t('web.activity.viewAll')}
                </Text>
              </Pressable>
            </View>

            {data.cases.length === 0 ? (
              <View style={styles.empty}>
                <Ionicons
                  name="folder-open-outline"
                  size={38}
                  color={
                    recoveryTheme.colors
                      .primaryBright
                  }
                />

                <Text style={styles.emptyTitle}>
                  {t('m.recoveryCenterScreen.noRecoveryCases')}
                </Text>

                <Text style={styles.emptyText}>
                  {t('m.recoveryCenterScreen.recoveryCasesWillAppearHere')}
                </Text>
              </View>
            ) : (
              data.cases.map(
                (item) => (
                  <RecoveryCaseCard
                    key={item.id}
                    item={item}
                    onPress={() =>
                      onNavigate?.(
                        "RECOVERY_CASE",
                        item.id,
                      )
                    }
                  />
                ),
              )
            )}
          </View>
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
          <RecoveryBottomNavigation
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
                recoveryTheme.colors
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
    gap: 10,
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
      recoveryTheme.colors.border,
    backgroundColor:
      recoveryTheme.colors.surface,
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
      recoveryTheme.colors.danger,
  },

  badgeText: {
    color:
      recoveryTheme.colors
        .textPrimary,
    fontSize: 11,
    fontWeight: "900",
  },

  heading: {
    marginTop: 2,
    color:
      recoveryTheme.colors
        .textPrimary,
    fontSize: 30,
    fontWeight: "900",
    letterSpacing: -1,
  },

  subtitle: {
    marginTop: -10,
    color:
      recoveryTheme.colors
        .textSecondary,
    fontSize: 15,
    lineHeight: 22,
  },

  casesCard: {
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 8,
    borderRadius:
      recoveryTheme.radius.large,
    borderWidth: 1,
    borderColor:
      recoveryTheme.colors.border,
    backgroundColor:
      recoveryTheme.colors.surface,
  },

  casesHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent:
      "space-between",
  },

  sectionTitle: {
    color:
      recoveryTheme.colors
        .textPrimary,
    fontSize: 24,
    fontWeight: "900",
  },

  link: {
    color:
      recoveryTheme.colors
        .primaryBright,
    fontSize: 14,
    fontWeight: "900",
  },

  empty: {
    minHeight: 150,
    alignItems: "center",
    justifyContent: "center",
  },

  emptyTitle: {
    marginTop: 14,
    color:
      recoveryTheme.colors
        .textPrimary,
    fontSize: 19,
    fontWeight: "900",
  },

  emptyText: {
    maxWidth: 290,
    marginTop: 8,
    color:
      recoveryTheme.colors
        .textSecondary,
    fontSize: 14,
    lineHeight: 21,
    textAlign: "center",
  },

  // In normal flow (not absolute) so the nav is always docked to the bottom edge
  // and the scrolling content ends above it instead of sliding underneath.
  bottomDock: {
    backgroundColor: recoveryTheme.colors.backgroundDeep,
    borderTopColor: recoveryTheme.colors.border,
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
