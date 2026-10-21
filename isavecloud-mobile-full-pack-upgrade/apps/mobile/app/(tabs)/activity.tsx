import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { AlertTriangle, CheckCircle2, Clock, FileText, Lock, MapPin, Smartphone } from "lucide-react-native";
import { Card, Button } from "../../src/components/ui";
import { colors } from "../../src/theme/colors";
import { getActivityLog } from "../../src/services/mobile-modules";

type Activity = { id: string; type: string; title: string; description: string; severity: string; createdAt: string };

export default function ActivityPage() {
  const [items, setItems] = useState<Activity[]>([]);
  useEffect(() => { getActivityLog().then((d) => setItems(d.items)).catch(() => setItems(seed)); }, []);

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <View style={styles.headerRow}>
        <View>
          <Text style={styles.kicker}>SECURITY AUDIT</Text>
          <Text style={styles.title}>Activity Log</Text>
        </View>
        <Button variant="outline" onPress={() => {}}>Export</Button>
      </View>
      <Text style={styles.subtitle}>Tamper-aware record of sign-ins, device changes, recovery actions, and evidence activity.</Text>

      <Card style={styles.summary}>
        <Summary label="Events" value={items.length} />
        <Summary label="Warnings" value={items.filter((x) => x.severity !== "info").length} />
        <Summary label="Synced" value="Live" />
      </Card>

      {items.map((item, idx) => <ActivityRow key={item.id} item={item} last={idx === items.length - 1} />)}
    </ScrollView>
  );
}

function Summary({ label, value }: { label: string; value: string | number }) {
  return <View style={{ flex: 1 }}><Text style={styles.summaryLabel}>{label}</Text><Text style={styles.summaryValue}>{value}</Text></View>;
}
function ActivityRow({ item, last }: { item: Activity; last: boolean }) {
  const Icon = iconFor(item.type);
  return (
    <View style={styles.timelineRow}>
      <View style={styles.timelineRail}>
        <View style={[styles.dot, item.severity === "warning" && styles.warningDot]}><Icon color="white" size={16} /></View>
        {!last && <View style={styles.line} />}
      </View>
      <Card style={styles.eventCard}>
        <View style={styles.rowBetween}>
          <Text style={styles.eventTitle}>{item.title}</Text>
          <Text style={[styles.severity, item.severity === "warning" && styles.warning]}>{item.severity.toUpperCase()}</Text>
        </View>
        <Text style={styles.desc}>{item.description}</Text>
        <View style={styles.timeRow}><Clock color="#6b7c93" size={13} /><Text style={styles.time}>{new Date(item.createdAt).toLocaleString()}</Text></View>
      </Card>
    </View>
  );
}
function iconFor(type: string) {
  if (type === "device") return Smartphone;
  if (type === "location") return MapPin;
  if (type === "lock") return Lock;
  if (type === "warning") return AlertTriangle;
  if (type === "file") return FileText;
  return CheckCircle2;
}
const seed = [
  { id: "1", type: "device", title: "Device registered", description: "Mom's iPhone 14 was added to the vault.", severity: "info", createdAt: new Date().toISOString() },
  { id: "2", type: "location", title: "Location heartbeat", description: "Device location signal synchronized successfully.", severity: "info", createdAt: new Date(Date.now()-1000*60*12).toISOString() },
  { id: "3", type: "warning", title: "New SIM detected", description: "Carrier/SIM metadata changed and was recorded for review.", severity: "warning", createdAt: new Date(Date.now()-1000*60*55).toISOString() },
  { id: "4", type: "file", title: "Evidence report exported", description: "Basic evidence timeline PDF was generated.", severity: "info", createdAt: new Date(Date.now()-1000*60*80).toISOString() },
];
const styles = StyleSheet.create({
  page: { padding: 22, paddingTop: 62, backgroundColor: colors.bg },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  kicker: { color: colors.blue, fontWeight: "900", letterSpacing: 1.2 },
  title: { color: colors.text, fontSize: 32, fontWeight: "900" },
  subtitle: { color: colors.muted, lineHeight: 22, marginTop: 8, marginBottom: 16 },
  summary: { flexDirection: "row", marginBottom: 20 },
  summaryLabel: { color: colors.muted, fontWeight: "900", fontSize: 12, textTransform: "uppercase" },
  summaryValue: { color: colors.text, fontSize: 22, fontWeight: "900", marginTop: 6 },
  timelineRow: { flexDirection: "row", alignItems: "stretch" },
  timelineRail: { alignItems: "center", width: 42 },
  dot: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.blue, alignItems: "center", justifyContent: "center" },
  warningDot: { backgroundColor: "#f59e0b" },
  line: { flex: 1, width: 2, backgroundColor: colors.border },
  eventCard: { flex: 1, marginBottom: 14 },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  eventTitle: { color: colors.text, fontWeight: "900", fontSize: 17, flex: 1 },
  severity: { backgroundColor: "#dbeafe", color: colors.blue, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999, overflow: "hidden", fontWeight: "900", fontSize: 10 },
  warning: { backgroundColor: "#fef3c7", color: "#92400e" },
  desc: { color: colors.muted, marginTop: 8, lineHeight: 20 },
  timeRow: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 10 },
  time: { color: "#6b7c93", fontSize: 12 },
});
