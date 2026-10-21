import { useEffect, useState } from "react";
import { Alert, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { Bell, Fingerprint, KeyRound, Lock, MapPin, ShieldCheck } from "lucide-react-native";
import { Card, Button } from "../../src/components/ui";
import { colors } from "../../src/theme/colors";
import { getSettings, updateSettings } from "../../src/services/mobile-modules";

type SettingsState = { biometric: boolean; lostModeAlerts: boolean; locationHeartbeat: boolean; trustedContactAlerts: boolean; evidenceAutoBackup: boolean; twoFactor: boolean };

export default function SettingsPage() {
  const [settings, setSettings] = useState<SettingsState>({ biometric: true, lostModeAlerts: true, locationHeartbeat: true, trustedContactAlerts: true, evidenceAutoBackup: false, twoFactor: true });
  useEffect(() => { getSettings().then((d) => setSettings(d.settings)).catch(() => {}); }, []);
  async function toggle(key: keyof SettingsState) {
    const next = { ...settings, [key]: !settings[key] };
    setSettings(next);
    try { await updateSettings(next); } catch {}
  }
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.kicker}>ACCOUNT SECURITY</Text>
      <Text style={styles.title}>Settings Log</Text>
      <Text style={styles.subtitle}>Control recovery notifications, biometric access, privacy defaults, and evidence protection behavior.</Text>

      <Card style={styles.profileCard}>
        <View style={styles.avatar}><ShieldCheck color="white" size={24} /></View>
        <View style={{ flex: 1 }}>
          <Text style={styles.profileName}>Jerry Wonder</Text>
          <Text style={styles.profileEmail}>jwonder@isavecloud.com</Text>
        </View>
        <Text style={styles.plan}>FREE</Text>
      </Card>

      <Section title="Security Controls" />
      <Setting icon={<Fingerprint color={colors.blue} />} title="Biometric Unlock" desc="Require Face ID/Fingerprint before sensitive actions." value={settings.biometric} onChange={() => toggle("biometric")} />
      <Setting icon={<KeyRound color={colors.blue} />} title="Two-Factor Authentication" desc="Extra verification for sign-in and report exports." value={settings.twoFactor} onChange={() => toggle("twoFactor")} />
      <Setting icon={<Lock color={colors.blue} />} title="Evidence Auto Backup" desc="Automatically protect evidence snapshots in the vault." value={settings.evidenceAutoBackup} onChange={() => toggle("evidenceAutoBackup")} />

      <Section title="Recovery Notifications" />
      <Setting icon={<Bell color={colors.blue} />} title="Lost Mode Alerts" desc="Notify when lost mode, SIM change, or lock command occurs." value={settings.lostModeAlerts} onChange={() => toggle("lostModeAlerts")} />
      <Setting icon={<MapPin color={colors.blue} />} title="Location Heartbeat" desc="Record consent-based location signal for recovery workflows." value={settings.locationHeartbeat} onChange={() => toggle("locationHeartbeat")} />
      <Setting icon={<Bell color={colors.blue} />} title="Trusted Contact Alerts" desc="Notify family contacts during recovery cases." value={settings.trustedContactAlerts} onChange={() => toggle("trustedContactAlerts")} />

      <Button variant="outline" onPress={() => Alert.alert("Settings Log", "Preference change history will appear in Activity Log.")}>View Settings Change Log</Button>
    </ScrollView>
  );
}
function Section({ title }: { title: string }) { return <Text style={styles.section}>{title}</Text>; }
function Setting({ icon, title, desc, value, onChange }: any) {
  return <Card style={styles.setting}><View style={styles.settingIcon}>{icon}</View><View style={{ flex: 1 }}><Text style={styles.settingTitle}>{title}</Text><Text style={styles.settingDesc}>{desc}</Text></View><Switch value={value} onValueChange={onChange} trackColor={{ true: "#bfdbfe", false: "#cbd5e1" }} thumbColor={value ? colors.blue : "#f8fafc"} /></Card>;
}
const styles = StyleSheet.create({
  page: { padding: 22, paddingTop: 62, backgroundColor: colors.bg, gap: 14 },
  kicker: { color: colors.blue, fontWeight: "900", letterSpacing: 1.2 },
  title: { color: colors.text, fontSize: 32, fontWeight: "900" },
  subtitle: { color: colors.muted, lineHeight: 22, marginBottom: 4 },
  profileCard: { flexDirection: "row", alignItems: "center", gap: 14 },
  avatar: { width: 50, height: 50, borderRadius: 25, backgroundColor: colors.blue, alignItems: "center", justifyContent: "center" },
  profileName: { color: colors.text, fontWeight: "900", fontSize: 18 },
  profileEmail: { color: colors.muted, marginTop: 3 },
  plan: { backgroundColor: "#dbeafe", color: colors.blue, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, overflow: "hidden", fontWeight: "900" },
  section: { color: colors.text, fontWeight: "900", fontSize: 18, marginTop: 8 },
  setting: { flexDirection: "row", alignItems: "center", gap: 12 },
  settingIcon: { width: 42, height: 42, borderRadius: 21, backgroundColor: "#eff6ff", alignItems: "center", justifyContent: "center" },
  settingTitle: { color: colors.text, fontSize: 16, fontWeight: "900" },
  settingDesc: { color: colors.muted, lineHeight: 19, marginTop: 3 },
});
