import React, {useEffect, useMemo, useRef} from "react";
import {Platform, StyleSheet, Text, View} from "react-native";

type LatLng = {latitude: number; longitude: number};

type Props = {
  point: LatLng & {accuracy: number | null};
  route: LatLng[];
  // Bump to re-centre the map on the device (after the user has panned away).
  recenterToken: number;
  // Draw a red-headed map pin whose tip is the exact position, instead of the blue "you are here" dot.
  pin?: boolean;
};

// OpenStreetMap + Leaflet inside a WebView: a real, pannable and zoomable map that
// needs no Google Maps key, so it works in Expo Go and in release builds alike.
// Use a licensed tile provider for production-scale traffic (OSM tile usage policy).
const LEAFLET_VERSION = "1.9.4";
// Public Mapbox token (pk.*) from EXPO_PUBLIC_MAPBOX_TOKEN; falls back to Esri tiles without it.
const MAPBOX_TOKEN = process.env.EXPO_PUBLIC_MAPBOX_TOKEN || "";

let WebViewComponent: any | null | undefined;
function getWebView() {
  if (Platform.OS === "web") return null;
  if (WebViewComponent === undefined) {
    try {
      WebViewComponent = require("react-native-webview").WebView;
    } catch {
      WebViewComponent = null;
    }
  }
  return WebViewComponent;
}

export const TILE_LAYER_JS = "(" + JSON.stringify(MAPBOX_TOKEN) + " ? L.tileLayer('https://api.mapbox.com/styles/v1/mapbox/streets-v12/tiles/512/{z}/{x}/{y}@2x?access_token=" + MAPBOX_TOKEN + "', {tileSize: 512, zoomOffset: -1, maxZoom: 22}) : L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {maxZoom: 19}))";
export const MAPBOX_PUBLIC_TOKEN = MAPBOX_TOKEN;

// A teardrop pin with a red head. The icon's anchor is its tip, so the tip sits on the coordinate.
const PIN_SVG = "<svg xmlns='http://www.w3.org/2000/svg' width='30' height='42' viewBox='0 0 30 42'><ellipse cx='15' cy='40' rx='6' ry='2' fill='rgba(0,0,0,.35)'/><path d='M15 1C7.3 1 1 7.1 1 14.7 1 25 15 40 15 40s14-15 14-25.3C29 7.1 22.7 1 15 1z' fill='#E53935' stroke='#7F1D1D' stroke-width='1.5'/><circle cx='15' cy='14.5' r='5.5' fill='#ffffff'/></svg>";

function buildHtml(initial: Props["point"], pin: boolean) {
  const start = JSON.stringify([initial.latitude, initial.longitude]);
  const markerJs = pin
    ? `L.marker(${start}, {icon: L.divIcon({className: 'pinicon', html: ${JSON.stringify(PIN_SVG)}, iconSize: [30, 42], iconAnchor: [15, 40]}), keyboard: false})`
    : `L.circleMarker(${start}, {radius: 9, color: '#ffffff', weight: 3, fillColor: '#3B7CFF', fillOpacity: 1})`;
  return `<!doctype html><html><head>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<link rel="stylesheet" href="https://unpkg.com/leaflet@${LEAFLET_VERSION}/dist/leaflet.css">
<style>.leaflet-bottom.leaflet-right .leaflet-control{margin:0}html,body,#map{height:100%;margin:0;background:#0b1a2d}.pinicon{background:none;border:none}.brand{background:rgba(11,26,45,.85);color:#e6eefb;font:600 11px sans-serif;padding:3px 8px;border-radius:6px 0 0 0;margin:0 !important;letter-spacing:.2px}</style>
</head><body><div id="map"></div>
<script src="https://unpkg.com/leaflet@${LEAFLET_VERSION}/dist/leaflet.js"></script>
<script>
var map = L.map('map', {zoomControl: false, attributionControl: false}).setView(${start}, 17);
L.control.zoom({position: 'topleft'}).addTo(map);
var brand = L.control({position: 'bottomright'});
brand.onAdd = function () {
  var el = L.DomUtil.create('div', 'brand');
  el.textContent = 'iSaveCloud Systems | \u00a9 Live Monitoring';
  return el;
};
brand.addTo(map);
${TILE_LAYER_JS}.addTo(map);
var accuracy = L.circle(${start}, {radius: 0, color: '#3B7CFF', weight: 1, fillColor: '#3B7CFF', fillOpacity: 0.15}).addTo(map);
var trail = L.polyline([], {color: '#3B7CFF', weight: 4, opacity: 0.8}).addTo(map);
var marker = ${markerJs}.addTo(map);
var follow = true;
map.on('dragstart', function () { follow = false; });
window.updateLocation = function (p) {
  var ll = [p.lat, p.lng];
  marker.setLatLng(ll);
  accuracy.setLatLng(ll).setRadius(Math.max(p.accuracy || 0, 5));
  trail.setLatLngs(p.route || []);
  if (follow) map.panTo(ll, {animate: true});
};
window.recenter = function (p) {
  follow = true;
  map.setView([p.lat, p.lng], Math.max(map.getZoom(), 16), {animate: true});
};
</script></body></html>`;
}

export function LocationMap({point, route, recenterToken, pin}: Props) {
  const WebView = getWebView();
  const ref = useRef<any>(null);
  // The page is built once; later fixes are pushed in without reloading it.
  const html = useMemo(() => buildHtml(point, pin === true), []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const payload = JSON.stringify({
      lat: point.latitude,
      lng: point.longitude,
      accuracy: point.accuracy,
      route: route.map((p) => [p.latitude, p.longitude]),
    });
    ref.current?.injectJavaScript(`window.updateLocation && window.updateLocation(${payload}); true;`);
  }, [point.latitude, point.longitude, point.accuracy, route]);

  useEffect(() => {
    if (recenterToken === 0) return;
    const payload = JSON.stringify({lat: point.latitude, lng: point.longitude});
    ref.current?.injectJavaScript(`window.recenter && window.recenter(${payload}); true;`);
  }, [recenterToken]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!WebView) {
    return (
      <View style={styles.fallback}>
        <Text style={styles.fallbackText}>
          {point.latitude.toFixed(5)}, {point.longitude.toFixed(5)}
        </Text>
      </View>
    );
  }

  return (
    <WebView
      ref={ref}
      originWhitelist={["*"]}
      source={{html, baseUrl: "https://isavecloud.app"}}
      javaScriptEnabled
      domStorageEnabled
      scrollEnabled={false}
      overScrollMode="never"
      setBuiltInZoomControls={false}
      style={styles.web}
    />
  );
}

const styles = StyleSheet.create({
  web: {flex: 1, backgroundColor: "#0b1a2d"},
  fallback: {flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "#0b1a2d"},
  fallbackText: {color: "#b8c5d9", fontSize: 15, fontWeight: "700"},
});
