import React, {useCallback, useEffect, useRef, useState} from "react";
import {
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import * as Location from "expo-location";
import {currentBatteryPercent} from "../../services/battery";
import {Ionicons} from "@expo/vector-icons";
import type {RecoveryCenterData} from "../../types/recovery-center.types";
import {recoveryTheme} from "../../theme/recovery.theme";
import {LocationMap} from "./LocationMap";
import {DirectionsModal} from "./DirectionsModal";
import {apiRequest} from "../../services/api";
import {useI18n} from "../../i18n/I18nProvider";

type Props = {
  liveLocation: RecoveryCenterData["liveLocation"];
  isCurrentInstallation: boolean;
  deviceId: string;
  accessToken?: string | null;
  onRefreshLocation: () => void;
};

type Point = {
  latitude: number;
  longitude: number;
  accuracy: number | null;
  updatedAt: string;
};

type PermissionState = "unknown" | "granted" | "denied";

const HEARTBEAT_INTERVAL_MS = 15_000;
const ROUTE_LIMIT = 30;
const STALE_AFTER_MS = 60 * 60 * 1000;
const colors = recoveryTheme.colors;

function timeAgo(iso: string): string {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (!Number.isFinite(seconds)) return "";
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`;
  return `${Math.floor(seconds / 86400)} d ago`;
}

export function LiveLocationCard({
  liveLocation,
  isCurrentInstallation,
  deviceId,
  accessToken,
  onRefreshLocation,
}: Props) {
  const {t, tx} = useI18n();
  const [recenterToken, setRecenterToken] = useState(0);
  const lastHeartbeat = useRef(0);

  const [permission, setPermission] = useState<PermissionState>("unknown");
  const [live, setLive] = useState<Point | null>(null);
  const [route, setRoute] = useState<Point[]>([]);
  const [busy, setBusy] = useState(false);

  const sendHeartbeat = useCallback(
    (point: Point, force = false) => {
      if (!accessToken || !deviceId || deviceId === "unregistered") return;
      const now = Date.now();
      if (!force && now - lastHeartbeat.current < HEARTBEAT_INTERVAL_MS) return;
      lastHeartbeat.current = now;
      void currentBatteryPercent().then(battery =>
        apiRequest("/mobile/location/heartbeat", {
          body: {
            accuracy: point.accuracy ?? undefined,
            battery,
            deviceId,
            latitude: point.latitude,
            longitude: point.longitude,
          },
          method: "POST",
          token: accessToken,
        }).catch(() => {}),
      );
    },
    [accessToken, deviceId],
  );

  const accept = useCallback(
    (position: Location.LocationObject, force = false) => {
      const point: Point = {
        accuracy: position.coords.accuracy ?? null,
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        updatedAt: new Date(position.timestamp || Date.now()).toISOString(),
      };
      setLive(point);
      setRoute((current) => [...current.slice(-(ROUTE_LIMIT - 1)), point]);
      sendHeartbeat(point, force);
    },
    [sendHeartbeat],
  );

  // Real GPS from this phone while the Recovery Center is open.
  useEffect(() => {
    if (!isCurrentInstallation) return;
    let cancelled = false;
    let subscription: Location.LocationSubscription | null = null;

    (async () => {
      const result = await Location.requestForegroundPermissionsAsync();
      if (cancelled) return;
      if (result.status !== "granted") {
        setPermission("denied");
        return;
      }
      setPermission("granted");
      try {
        const first = await Location.getCurrentPositionAsync({accuracy: Location.Accuracy.Balanced});
        if (!cancelled) accept(first, true);
      } catch {
        // Fall through to the watcher, which keeps trying.
      }
      subscription = await Location.watchPositionAsync(
        {accuracy: Location.Accuracy.Balanced, distanceInterval: 10, timeInterval: 10_000},
        (position) => {
          if (!cancelled) accept(position);
        },
      );
    })().catch(() => {});

    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, [isCurrentInstallation, accept]);

  const server = liveLocation.location;
  const display: Point | null =
    live ??
    (server
      ? {
          accuracy: server.accuracyMeters,
          latitude: server.latitude,
          longitude: server.longitude,
          updatedAt: server.recordedAt,
        }
      : null);

  const isLive = Boolean(live);
  const stale = display ? Date.now() - new Date(display.updatedAt).getTime() > STALE_AFTER_MS : false;
  const statusColor = permission === "denied" && !display ? colors.danger : !display ? colors.textMuted : isLive || !stale ? colors.success : colors.warning;
  const statusText = permission === "denied" && !display
    ? tx("Location permission is off")
    : !display
      ? t("m.liveLocationCard.waitingForSignal")
      : isLive
        ? tx("Live from this phone")
        : stale
          ? tx("Last known location")
          : t("m.liveLocationCard.locationAvailable");

  const recenter = useCallback(() => setRecenterToken((n) => n + 1), []);

  async function refresh() {
    setBusy(true);
    try {
      if (isCurrentInstallation && permission === "granted") {
        const fix = await Location.getCurrentPositionAsync({accuracy: Location.Accuracy.High});
        accept(fix, true);
      }
      onRefreshLocation();
    } catch {
      onRefreshLocation();
    } finally {
      setBusy(false);
    }
  }

  const [directionsOpen, setDirectionsOpen] = useState(false);
  // Directions open inside the app (see DirectionsModal), not in an external maps app.
  const openInMaps = () => { if (display) setDirectionsOpen(true); };

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.headerCopy}>
          <Text style={styles.title}>{t("m.liveLocationCard.liveLocation")}</Text>
          <View style={styles.statusRow}>
            <View style={[styles.dot, {backgroundColor: statusColor}]} />
            <Text style={styles.statusText} numberOfLines={1}>
              {statusText}
              {display ? ` · ${timeAgo(display.updatedAt)}` : ""}
            </Text>
          </View>
        </View>

        <Pressable
          accessibilityLabel={tx("Refresh location")}
          disabled={busy}
          onPress={() => void refresh()}
          style={({pressed}) => [styles.iconButton, (pressed || busy) && styles.pressed]}
        >
          <Ionicons name="refresh" size={17} color={colors.primaryBright} />
        </Pressable>
      </View>

      <View style={styles.mapFrame}>
        {display ? (
          <>
            <LocationMap point={display} route={route} recenterToken={recenterToken} />

            <View style={styles.mapButtons}>
              <Pressable accessibilityLabel={tx("Center map")} onPress={recenter} style={styles.mapButton}>
                <Ionicons name="locate" size={17} color={colors.textPrimary} />
              </Pressable>
              <Pressable accessibilityLabel={tx("Open in Maps")} onPress={openInMaps} style={styles.mapButton}>
                <Ionicons name="navigate" size={17} color={colors.textPrimary} />
              </Pressable>
            </View>
          </>
        ) : (
          <View style={styles.mapEmpty}>
            <Ionicons name={permission === "denied" ? "location-outline" : "radio-outline"} size={32} color={colors.textMuted} />
            <Text style={styles.mapEmptyText}>
              {permission === "denied" ? tx("Allow location to see this device on the map") : t("m.liveLocationCard.noLocationSignalYet")}
            </Text>
            {permission === "denied" ? (
              <Pressable onPress={() => void Linking.openSettings()} style={styles.settingsButton}>
                <Text style={styles.settingsButtonText}>{tx("Open settings")}</Text>
              </Pressable>
            ) : null}
          </View>
        )}
      </View>

      {display ? (
        <View style={styles.stats}>
          <Stat label={tx("Latitude")} value={display.latitude.toFixed(5)} />
          <Stat label={tx("Longitude")} value={display.longitude.toFixed(5)} />
          <Stat label={tx("Accuracy")} value={display.accuracy != null ? `±${Math.round(display.accuracy)} m` : "—"} />
        </View>
      ) : null}

      <View style={styles.note}>
        <Text style={styles.noteText}>
          {isCurrentInstallation
            ? t("m.liveLocationCard.thisDeviceCanReportAnd")
            : t("m.liveLocationCard.thisRegisteredDeviceCanReceive")}
        </Text>
        <Text style={styles.credit}>Map data © OpenStreetMap contributors</Text>
      </View>
      <DirectionsModal visible={directionsOpen} destination={display ? {latitude: display.latitude, longitude: display.longitude} : null} onClose={() => setDirectionsOpen(false)} />
    </View>
  );
}

function Stat({label, value}: {label: string; value: string}) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue} numberOfLines={1}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    overflow: "hidden",
  },

  header: {
    padding: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },

  headerCopy: {flex: 1},

  title: {
    color: colors.textPrimary,
    fontSize: 16,
    fontWeight: "900",
  },

  statusRow: {
    marginTop: 3,
    flexDirection: "row",
    alignItems: "center",
  },

  dot: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },

  statusText: {
    flex: 1,
    marginLeft: 6,
    color: colors.textSecondary,
    fontSize: 12,
  },

  iconButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceElevated,
  },

  pressed: {opacity: 0.6},

  mapFrame: {
    height: 190,
    backgroundColor: colors.backgroundDeep,
  },

  mapButtons: {
    position: "absolute",
    top: 8,
    right: 8,
    gap: 6,
  },

  mapButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: "rgba(11,26,45,0.9)",
  },

  mapEmpty: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
    gap: 10,
  },

  mapEmptyText: {
    color: colors.textSecondary,
    fontSize: 13,
    fontWeight: "700",
    textAlign: "center",
  },

  mapEmptyHint: {
    color: colors.textMuted,
    fontSize: 12,
    textAlign: "center",
  },

  settingsButton: {
    marginTop: 4,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: colors.primary,
  },

  settingsButtonText: {
    color: colors.textPrimary,
    fontSize: 13,
    fontWeight: "800",
  },

  stats: {
    flexDirection: "row",
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },

  stat: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },

  statLabel: {
    color: colors.textMuted,
    fontSize: 10,
    fontWeight: "700",
    textTransform: "uppercase",
  },

  statValue: {
    marginTop: 2,
    color: colors.textPrimary,
    fontSize: 13,
    fontWeight: "800",
  },

  note: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: colors.surfaceElevated,
  },

  credit: {
    marginTop: 6,
    color: colors.textMuted,
    fontSize: 10,
  },

  noteText: {
    color: colors.textSecondary,
    fontSize: 11,
    lineHeight: 15,
  },
});
