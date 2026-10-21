import React, { useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { CreditCard } from "lucide-react-native";
import { LogoCard } from "../../src/components/LogoCard";
import { Card, StatCard, Button } from "../../src/components/ui";
import { getMe, logout } from "../../src/services/session";
import { mockUpgrade } from "../../src/services/billing";
import { colors } from "../../src/theme/colors";

export default function Dashboard() {
  const [user, setUser] = useState<any>();
  const load = () => getMe().then(setUser).catch(() => router.replace("/login"));
  useEffect(() => { load(); }, []);
  if (!user) return <View style={styles.loading}><Text>Loading dashboard...</Text></View>;
  const days = Math.max(0, Math.ceil((new Date(user.trial_expires_at).getTime() - Date.now()) / 86400000));
  async function upgrade(plan: "basic" | "pro" | "enterprise") { await mockUpgrade(plan); Alert.alert("Plan Updated", `Upgraded to ${plan}.`); load(); }
  return <ScrollView contentContainerStyle={styles.page}>
    <LogoCard showSignOut onSignOut={async () => { await logout(); router.replace("/login"); }} />
    <Card style={{ marginTop: 20 }}><Text style={styles.kicker}>USER DASHBOARD</Text><Text style={styles.welcome}>Welcome, {user.full_name}</Text><Text style={styles.email}>{user.email}</Text></Card>
    <View style={styles.statGrid}><StatCard label="Plan" value={user.plan === "trial" ? "Free" : user.plan} /><StatCard label="Storage" value={`${user.storage_limit_gb} GB`} /></View>
    <View style={styles.statGrid}><StatCard label="Devices" value={user.max_devices ?? "∞"} /><StatCard label="Cases" value={user.max_recovery_cases ?? "∞"} /></View>
    {user.plan === "trial" && <Card style={{ marginTop: 16 }}><Text style={styles.cardTitle}>Free Trial</Text><Text style={styles.email}>{days} days remaining. Limited Basic dashboard functions are active.</Text></Card>}
    <Card style={{ marginTop: 18 }}><Text style={styles.actionTitle}>New Device Registration</Text><Pressable onPress={() => router.push("/(tabs)/register-device")}><Text style={styles.actionText}>Register Device</Text></Pressable></Card>
    <Card style={{ marginTop: 18 }}><Text style={styles.actionTitle}>Your Devices</Text><Pressable onPress={() => router.push("/(tabs)/my-devices")}><Text style={styles.actionText}>My Devices</Text></Pressable></Card>
    <Card style={{ marginTop: 18 }}><Text style={styles.actionTitle}>Upgrade Access</Text><View style={{ gap: 10, marginTop: 12 }}><Button onPress={() => upgrade("basic")} variant="outline">Personal / Basic - $9.99</Button><Button onPress={() => upgrade("pro")} variant="outline">Professional - $29.99</Button><Button onPress={() => upgrade("enterprise")}>Agency / Enterprise - $99.99</Button></View></Card>
  </ScrollView>;
}
const styles = StyleSheet.create({ page: { flexGrow: 1, backgroundColor: colors.bg, padding: 22, paddingTop: 58 }, loading: { flex: 1, alignItems: "center", justifyContent: "center" }, kicker: { color: colors.blue, fontWeight: "900" }, welcome: { color: colors.text, fontSize: 28, fontWeight: "900", marginTop: 12 }, email: { color: colors.muted, fontSize: 16, marginTop: 8 }, statGrid: { flexDirection: "row", gap: 14, marginTop: 14 }, cardTitle: { fontSize: 22, color: colors.text, fontWeight: "900" }, actionTitle: { fontSize: 22, color: colors.blue, fontWeight: "900" }, actionText: { fontSize: 16, marginTop: 12, color: "#333" } });
