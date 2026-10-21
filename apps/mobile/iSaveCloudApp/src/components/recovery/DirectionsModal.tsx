import React, {useEffect, useMemo, useRef, useState} from "react";
import {ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, Text, View} from "react-native";
import * as Location from "expo-location";
import {Ionicons} from "@expo/vector-icons";
import {recoveryTheme} from "../../theme/recovery.theme";
import {MAPBOX_PUBLIC_TOKEN, TILE_LAYER_JS} from "./LocationMap";

type LatLng = {latitude: number; longitude: number};
type Step = {text: string; distance: number};
type Route = {coords: [number, number][]; distance: number; duration: number; steps: Step[]};
type Mode = "driving" | "walking";

const colors = recoveryTheme.colors;
let WebViewComponent: any | null | undefined;
function getWebView() {
  if (WebViewComponent === undefined) {
    try {
      WebViewComponent = require("react-native-webview").WebView;
    } catch {
      WebViewComponent = null;
    }
  }
  return WebViewComponent;
}

function distanceMeters(a: LatLng, b: LatLng) {
  const r = 6371000;
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLng = (b.longitude - a.longitude) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
}
const fmtDist = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);
const fmtTime = (s: number) =>
  s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : `${Math.max(1, Math.round(s / 60))} min`;

// Leaflet page: destination pin, origin dot and the route line, driven by injected calls.
const html = `<!doctype html><html><head>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<style>.leaflet-bottom.leaflet-right .leaflet-control{margin:0}html,body,#map{height:100%;margin:0;background:#0b1a2d}.brand{background:rgba(11,26,45,.85);color:#e6eefb;font:600 11px sans-serif;padding:3px 8px;border-radius:6px 0 0 0;margin:0 !important}</style>
</head><body><div id="map"></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
var map = L.map('map', {zoomControl: false, attributionControl: false}).setView([0, 0], 2);
L.control.zoom({position: 'topleft'}).addTo(map);
var brand = L.control({position: 'bottomright'});
brand.onAdd = function () { var el = L.DomUtil.create('div', 'brand'); el.textContent = 'iSaveCloud Systems | \\u00a9 Live Monitoring'; return el; };
brand.addTo(map);
${TILE_LAYER_JS}.addTo(map);
var layers = L.layerGroup().addTo(map);
window.show = function (d) {
  layers.clearLayers();
  var pts = [];
  if (d.route && d.route.length) { L.polyline(d.route, {color: '#3B7CFF', weight: 6, opacity: 0.9}).addTo(layers); pts = pts.concat(d.route); }
  if (d.origin) { L.circleMarker(d.origin, {radius: 9, color: '#fff', weight: 3, fillColor: '#3B7CFF', fillOpacity: 1}).addTo(layers); pts.push(d.origin); }
  L.circleMarker(d.dest, {radius: 11, color: '#fff', weight: 3, fillColor: '#FF4D4F', fillOpacity: 1}).addTo(layers); pts.push(d.dest);
  var bounds = L.latLngBounds(pts);
  if (bounds.getNorthEast().distanceTo(bounds.getSouthWest()) > 50) map.fitBounds(bounds, {padding: [40, 40]}); else map.setView(d.dest, 17);
};
</script></body></html>`;

export function DirectionsModal({
  visible,
  destination,
  onClose,
}: {
  visible: boolean;
  destination: LatLng | null;
  onClose: () => void;
}) {
  const ref = useRef<any>(null);
  const [ready, setReady] = useState(false);
  const [origin, setOrigin] = useState<LatLng | null>(null);
  const [mode, setMode] = useState<Mode>("driving");
  const [route, setRoute] = useState<Route | null>(null);
  const [status, setStatus] = useState<"loading" | "ok" | "error" | "here">("loading");
  const [error, setError] = useState("");
  const Web = getWebView();

  // Where the viewer is now.
  useEffect(() => {
    if (!visible) return;
    setOrigin(null);
    setRoute(null);
    setStatus("loading");
    setError("");
    (async () => {
      try {
        const perm = await Location.requestForegroundPermissionsAsync();
        if (perm.status !== "granted") throw new Error("Allow location to get directions from where you are.");
        const p = await Location.getCurrentPositionAsync({accuracy: Location.Accuracy.High});
        setOrigin({latitude: p.coords.latitude, longitude: p.coords.longitude});
      } catch (e) {
        setError(e instanceof Error ? e.message : "Unable to read your location.");
        setStatus("error");
      }
    })();
  }, [visible]);

  // Route from the viewer to the device.
  useEffect(() => {
    if (!visible || !origin || !destination) return;
    if (distanceMeters(origin, destination) < 30) {
      setRoute(null);
      setStatus("here");
      return;
    }
    if (!MAPBOX_PUBLIC_TOKEN) {
      setError("Directions are not configured.");
      setStatus("error");
      return;
    }
    let cancelled = false;
    setStatus("loading");
    const url = `https://api.mapbox.com/directions/v5/mapbox/${mode}/${origin.longitude},${origin.latitude};${destination.longitude},${destination.latitude}?geometries=geojson&steps=true&overview=full&access_token=${MAPBOX_PUBLIC_TOKEN}`;
    fetch(url)
      .then((r) => r.json())
      .then((j) => {
        if (cancelled) return;
        const r = j.routes?.[0];
        if (!r) throw new Error("No route found between your location and the device.");
        setRoute({
          coords: r.geometry.coordinates.map((c: number[]) => [c[1], c[0]]),
          distance: r.distance,
          duration: r.duration,
          steps: (r.legs?.[0]?.steps || [])
            .map((s: any) => ({text: s.maneuver?.instruction || "", distance: s.distance}))
            .filter((s: Step) => s.text),
        });
        setStatus("ok");
      })
      .catch((e) => {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "Unable to load directions.");
        setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [visible, origin, destination, mode]);

  useEffect(() => {
    if (!ready || !destination || !origin) return;
    const d = {
      dest: [destination.latitude, destination.longitude],
      origin: [origin.latitude, origin.longitude],
      route: route?.coords || [],
    };
    ref.current?.injectJavaScript(`window.show && window.show(${JSON.stringify(d)}); true;`);
  }, [ready, route, origin, destination]);

  const steps = useMemo(() => route?.steps || [], [route]);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={styles.root}>
        <View style={styles.header}>
          <Pressable onPress={onClose} style={styles.close} accessibilityLabel="Close directions">
            <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
          </Pressable>
          <Text style={styles.title}>Directions to device</Text>
          <View style={styles.modes}>
            {(["driving", "walking"] as Mode[]).map((m) => (
              <Pressable key={m} onPress={() => setMode(m)} style={[styles.mode, mode === m && styles.modeActive]}>
                <Ionicons name={m === "driving" ? "car" : "walk"} size={18} color={mode === m ? "#fff" : colors.textSecondary} />
              </Pressable>
            ))}
          </View>
        </View>

        <View style={styles.mapWrap}>
          {Web ? (
            <Web
              ref={ref}
              originWhitelist={["*"]}
              source={{html, baseUrl: "https://isavecloud.app"}}
              javaScriptEnabled
              domStorageEnabled
              onLoadEnd={() => setReady(true)}
              scrollEnabled={false}
              overScrollMode="never"
              style={styles.web}
            />
          ) : null}
        </View>

        <View style={styles.panel}>
          {status === "loading" ? <ActivityIndicator color={colors.primaryBright} /> : null}
          {status === "error" ? <Text style={styles.error}>{error}</Text> : null}
          {status === "here" ? <Text style={styles.summary}>You are at the location of this device.</Text> : null}
          {status === "ok" && route ? (
            <>
              <Text style={styles.summary}>
                {fmtTime(route.duration)} · {fmtDist(route.distance)}
              </Text>
              <FlatList
                data={steps}
                keyExtractor={(_, i) => String(i)}
                style={styles.steps}
                renderItem={({item}) => (
                  <View style={styles.step}>
                    <Ionicons name="arrow-forward-circle-outline" size={20} color={colors.primaryBright} />
                    <Text style={styles.stepText}>{item.text}</Text>
                    <Text style={styles.stepDist}>{fmtDist(item.distance)}</Text>
                  </View>
                )}
              />
            </>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1, backgroundColor: colors.background},
  header: {flexDirection: "row", alignItems: "center", paddingTop: 44, paddingHorizontal: 14, paddingBottom: 10, gap: 12},
  close: {width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: colors.surfaceElevated, borderWidth: 1, borderColor: colors.border},
  title: {flex: 1, color: colors.textPrimary, fontSize: 18, fontWeight: "900"},
  modes: {flexDirection: "row", gap: 6},
  mode: {width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: colors.surfaceElevated, borderWidth: 1, borderColor: colors.border},
  modeActive: {backgroundColor: colors.primary, borderColor: colors.primary},
  mapWrap: {flex: 1},
  web: {flex: 1, backgroundColor: "#0b1a2d"},
  panel: {maxHeight: 260, minHeight: 90, padding: 16, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border},
  summary: {color: colors.textPrimary, fontSize: 18, fontWeight: "900", marginBottom: 8},
  error: {color: colors.warning, fontSize: 14, lineHeight: 20},
  steps: {flexGrow: 0},
  step: {flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 7},
  stepText: {flex: 1, color: colors.textSecondary, fontSize: 14},
  stepDist: {color: colors.textMuted, fontSize: 12},
});
