import React, { useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, View } from "react-native";
import { Smartphone } from "lucide-react-native";
import { Button, Card, Input } from "../../src/components/ui";
import { buildMobileAutoPayload, lookupDevice, registerDevice } from "../../src/services/devices";
import { colors } from "../../src/theme/colors";

export default function RegisterDevice() {
  const [payload, setPayload] = useState<any>({ deviceName: "Mom's iPhone 14", deviceType: "phone", registrationSource: "manual", brand: "Apple", model: "iPhone 14", osFamily: "iOS", osVersion: "17.5.1", imei: "359123456789012", esn: "8901234567890123456", serialNumber: "F17D3X6Q0G", storageCapacity: "128 GB", color: "Blue" });
  const [imageUrl, setImageUrl] = useState("/devices/generic-phone.png");
  async function autoDetect() { const p = buildMobileAutoPayload(); setPayload((x:any) => ({...x, ...p})); Alert.alert("Auto-detected", "Mobile device details were filled."); }
  async function lookup() { const data = await lookupDevice(payload); setImageUrl(data.device?.image_url ?? data.imageUrl); Alert.alert(data.matched ? "Device matched" : "No exact match", data.matched ? `${data.device.brand} ${data.device.model}` : "Generic image selected"); }
  async function save() { const d = await registerDevice({ ...payload, deviceImageUrl: imageUrl }); Alert.alert("Device Registered", d.device_name); }
  const set = (k:string) => (v:string) => setPayload((p:any) => ({...p, [k]: v}));
  return <ScrollView contentContainerStyle={styles.page}>
    <Text style={styles.title}>Register Device</Text>
    <Card><View style={styles.hero}><View style={styles.imageBox}><Smartphone color="#465a77" size={70} /></View><View style={{flex:1}}><Text style={styles.deviceTitle}>{payload.deviceName}</Text><Text style={styles.sub}>{payload.brand} {payload.model}</Text><Text style={styles.sub}>Image: {imageUrl}</Text></View></View></Card>
    <View style={{ height: 14 }} />
    <Card>
      <Input label="Device Name" value={payload.deviceName} onChangeText={set("deviceName")} />
      <Input label="Brand" value={payload.brand} onChangeText={set("brand")} />
      <Input label="Model" value={payload.model} onChangeText={set("model")} />
      <Input label="OS Version" value={payload.osVersion} onChangeText={set("osVersion")} />
      <Input label="IMEI" value={payload.imei} onChangeText={set("imei")} />
      <Input label="ESN / MEID" value={payload.esn} onChangeText={set("esn")} />
      <Input label="Serial" value={payload.serialNumber} onChangeText={set("serialNumber")} />
      <Input label="Storage" value={payload.storageCapacity} onChangeText={set("storageCapacity")} />
      <Input label="Color" value={payload.color} onChangeText={set("color")} />
      <View style={{ gap: 10 }}><Button variant="outline" onPress={autoDetect}>Auto Detect This Mobile</Button><Button variant="outline" onPress={lookup}>Lookup Image</Button><Button onPress={save}>Save Device</Button></View>
    </Card>
  </ScrollView>;
}
const styles = StyleSheet.create({ page: { flexGrow: 1, backgroundColor: colors.bg, padding: 22, paddingTop: 58 }, title: { fontSize: 30, fontWeight: "900", color: colors.text, marginBottom: 16 }, hero: { flexDirection: "row", gap: 18, alignItems: "center" }, imageBox: { width: 120, height: 120, borderRadius: 14, backgroundColor: "#eef3fa", alignItems: "center", justifyContent: "center" }, deviceTitle: { fontSize: 22, fontWeight: "900", color: colors.text }, sub: { color: colors.muted, marginTop: 6 } });
