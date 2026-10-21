import { useEffect, useState } from "react";
import { Alert, Linking, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { BookOpen, Headphones, LifeBuoy, Mail, MessageCircle, Phone, ShieldCheck } from "lucide-react-native";
import { Card, Button } from "../../src/components/ui";
import { colors } from "../../src/theme/colors";
import { createSupportTicket, getSupportHome } from "../../src/services/mobile-modules";

export default function SupportPage() {
  const [subject, setSubject] = useState("Recovery assistance request");
  const [message, setMessage] = useState("I need help with my iSaveCloud recovery account.");
  const [status, setStatus] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => { getSupportHome().then(setStatus).catch(() => setStatus({ responseTime: "Under 4 hours", priority: "Standard" })); }, []);

  async function submit() {
    try {
      setLoading(true);
      await createSupportTicket({ subject, message, priority: "standard" });
      Alert.alert("Ticket created", "Support received your request.");
    } catch {
      Alert.alert("Demo mode", "Support ticket endpoint is ready for backend wiring.");
    } finally { setLoading(false); }
  }

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.kicker}>HELP CENTER</Text>
      <Text style={styles.title}>Support</Text>
      <Text style={styles.subtitle}>Get help with account recovery, payments, device registration, police reports, and evidence exports.</Text>

      <Card style={styles.hero}>
        <View style={styles.heroIcon}><Headphones color="white" size={28} /></View>
        <View style={{ flex: 1 }}>
          <Text style={styles.heroTitle}>iSaveCloud Support</Text>
          <Text style={styles.heroText}>Typical response: {status?.responseTime ?? "Under 4 hours"}</Text>
        </View>
      </Card>

      <View style={styles.quickGrid}>
        <Quick icon={<Phone color={colors.blue} />} title="Call" value="+1 (240) 901 5567" onPress={() => Linking.openURL("tel:+12409015567")} />
        <Quick icon={<Mail color={colors.blue} />} title="Email" value="support@isavecloud.com" onPress={() => Linking.openURL("mailto:support@isavecloud.com")} />
      </View>

      <Card style={{ gap: 12 }}>
        <View style={styles.cardHeader}><LifeBuoy color={colors.blue} /><Text style={styles.cardTitle}>Create Support Ticket</Text></View>
        <TextInput value={subject} onChangeText={setSubject} style={styles.input} placeholder="Subject" />
        <TextInput value={message} onChangeText={setMessage} style={[styles.input, styles.message]} placeholder="Describe the issue" multiline />
        <Button loading={loading} onPress={submit}>Submit Ticket</Button>
      </Card>

      <Text style={styles.sectionTitle}>Popular Help Topics</Text>
      <HelpTopic title="How to register a phone" desc="Manual, USB helper, and mobile auto-detect registration." />
      <HelpTopic title="How billing upgrades unlock features" desc="RevenueCat payment updates your plan and dashboard access." />
      <HelpTopic title="How police reports are generated" desc="Digital evidence, timeline, chain-of-custody, and verification." />
    </ScrollView>
  );
}
function Quick({ icon, title, value, onPress }: any) { return <Card style={styles.quick}><View style={styles.quickIcon}>{icon}</View><Text style={styles.quickTitle}>{title}</Text><Text style={styles.quickValue}>{value}</Text><Button variant="outline" onPress={onPress}>Open</Button></Card>; }
function HelpTopic({ title, desc }: { title: string; desc: string }) { return <Card style={styles.topic}><BookOpen color={colors.blue} /><View style={{ flex: 1 }}><Text style={styles.topicTitle}>{title}</Text><Text style={styles.topicDesc}>{desc}</Text></View><ShieldCheck color={colors.green} size={20} /></Card>; }
const styles = StyleSheet.create({
  page: { padding: 22, paddingTop: 62, backgroundColor: colors.bg, gap: 14 },
  kicker: { color: colors.blue, fontWeight: "900", letterSpacing: 1.2 },
  title: { color: colors.text, fontSize: 32, fontWeight: "900" },
  subtitle: { color: colors.muted, lineHeight: 22, marginBottom: 4 },
  hero: { flexDirection: "row", gap: 14, alignItems: "center", backgroundColor: "#082f70" },
  heroIcon: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.blue, alignItems: "center", justifyContent: "center" },
  heroTitle: { color: "white", fontWeight: "900", fontSize: 20 },
  heroText: { color: "#bfdbfe", marginTop: 4 },
  quickGrid: { flexDirection: "row", gap: 12 },
  quick: { flex: 1, gap: 8 },
  quickIcon: { width: 42, height: 42, borderRadius: 21, backgroundColor: "#eff6ff", alignItems: "center", justifyContent: "center" },
  quickTitle: { color: colors.text, fontWeight: "900" },
  quickValue: { color: colors.muted, fontSize: 12 },
  cardHeader: { flexDirection: "row", alignItems: "center", gap: 10 },
  cardTitle: { color: colors.text, fontSize: 18, fontWeight: "900" },
  input: { borderWidth: 1, borderColor: colors.border, backgroundColor: "white", borderRadius: 14, padding: 14 },
  message: { minHeight: 110, textAlignVertical: "top" },
  sectionTitle: { color: colors.text, fontSize: 21, fontWeight: "900", marginTop: 6 },
  topic: { flexDirection: "row", gap: 12, alignItems: "center" },
  topicTitle: { color: colors.text, fontWeight: "900" },
  topicDesc: { color: colors.muted, marginTop: 3, lineHeight: 19 },
});
