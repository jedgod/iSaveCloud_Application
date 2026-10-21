import { useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Crown, Mail, ShieldCheck, UserPlus, Users } from "lucide-react-native";
import { Card, Button } from "../../src/components/ui";
import { colors } from "../../src/theme/colors";
import { getFamilyMembers, inviteFamilyMember } from "../../src/services/mobile-modules";

type Member = { id: string; name: string; email: string; role: string; status: string; canRecover: boolean };

export default function FamilyPage() {
  const [members, setMembers] = useState<Member[]>([]);
  const [name, setName] = useState("Michael Coffie");
  const [email, setEmail] = useState("michael@example.com");
  const [loading, setLoading] = useState(false);

  async function load() {
    try { setMembers((await getFamilyMembers()).members); } catch { setMembers(seedMembers); }
  }
  useEffect(() => { load(); }, []);

  async function invite() {
    try {
      setLoading(true);
      await inviteFamilyMember({ name, email, role: "trusted_contact" });
      Alert.alert("Invite sent", "Trusted family recovery contact invited.");
      await load();
    } catch {
      Alert.alert("Demo mode", "Invite action is ready for backend wiring.");
    } finally { setLoading(false); }
  }

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.kicker}>TRUSTED CONTACTS</Text>
      <Text style={styles.title}>Family Recovery</Text>
      <Text style={styles.subtitle}>Invite trusted contacts who can help verify ownership, receive lost-mode alerts, and support recovery workflows.</Text>

      <Card style={styles.inviteCard}>
        <View style={styles.cardHeader}>
          <UserPlus color={colors.blue} size={24} />
          <Text style={styles.cardTitle}>Invite Family Contact</Text>
        </View>
        <TextInput value={name} onChangeText={setName} placeholder="Full name" style={styles.input} />
        <TextInput value={email} onChangeText={setEmail} placeholder="Email address" autoCapitalize="none" keyboardType="email-address" style={styles.input} />
        <Button loading={loading} onPress={invite}>Send Secure Invite</Button>
      </Card>

      <Text style={styles.sectionTitle}>Active Contacts</Text>
      {members.map((m) => <MemberCard key={m.id} member={m} />)}
    </ScrollView>
  );
}

function MemberCard({ member }: { member: Member }) {
  return (
    <Card style={styles.memberCard}>
      <View style={styles.avatar}><Users color="white" size={20} /></View>
      <View style={{ flex: 1 }}>
        <View style={styles.rowBetween}>
          <Text style={styles.memberName}>{member.name}</Text>
          <Text style={[styles.badge, member.status === "active" ? styles.active : styles.pending]}>{member.status.toUpperCase()}</Text>
        </View>
        <Text style={styles.memberEmail}><Mail size={13} color={colors.muted as any} /> {member.email}</Text>
        <View style={styles.permissions}>
          <View style={styles.permission}><ShieldCheck color={colors.blue} size={13} /><Text style={styles.permissionText}>Recovery alerts</Text></View>
          {member.canRecover && <View style={styles.permission}><Crown color={colors.blue} size={13} /><Text style={styles.permissionText}>Ownership witness</Text></View>}
        </View>
      </View>
    </Card>
  );
}

const seedMembers = [
  { id: "1", name: "Michael Coffie", email: "michael@example.com", role: "trusted_contact", status: "active", canRecover: true },
  { id: "2", name: "Mom", email: "mom@example.com", role: "viewer", status: "pending", canRecover: false },
];

const styles = StyleSheet.create({
  page: { padding: 22, paddingTop: 62, backgroundColor: colors.bg, gap: 16 },
  kicker: { color: colors.blue, fontWeight: "900", letterSpacing: 1.2 },
  title: { color: colors.text, fontSize: 32, fontWeight: "900" },
  subtitle: { color: colors.muted, lineHeight: 22, marginBottom: 4 },
  inviteCard: { gap: 12 },
  cardHeader: { flexDirection: "row", alignItems: "center", gap: 10 },
  cardTitle: { fontSize: 19, fontWeight: "900", color: colors.text },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 14, backgroundColor: "white", padding: 14, color: colors.text },
  sectionTitle: { fontSize: 22, fontWeight: "900", color: colors.text, marginTop: 8 },
  memberCard: { flexDirection: "row", gap: 14, alignItems: "flex-start" },
  avatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.blue, alignItems: "center", justifyContent: "center" },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 },
  memberName: { color: colors.text, fontSize: 17, fontWeight: "900" },
  memberEmail: { color: colors.muted, marginTop: 5 },
  badge: { overflow: "hidden", paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, fontSize: 11, fontWeight: "900" },
  active: { backgroundColor: "#dcfce7", color: "#15803d" },
  pending: { backgroundColor: "#fef3c7", color: "#92400e" },
  permissions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 },
  permission: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "#eff6ff", borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6 },
  permissionText: { color: colors.blue, fontSize: 12, fontWeight: "800" },
});
