import React from "react";
import { Pressable, Text, TextInput, View, StyleSheet, ActivityIndicator } from "react-native";
import { colors } from "../theme/colors";

export function Card({ children, style }: { children: React.ReactNode; style?: any }) {
  return <View style={[styles.card, style]}>{children}</View>;
}
export function Button({ children, onPress, variant = "primary", loading }: { children: React.ReactNode; onPress?: () => void; variant?: "primary" | "outline" | "ghost"; loading?: boolean }) {
  return <Pressable onPress={onPress} disabled={loading} style={[styles.button, variant === "outline" && styles.outline, variant === "ghost" && styles.ghost]}>{loading ? <ActivityIndicator color={variant === "primary" ? "white" : colors.blue} /> : <Text style={[styles.buttonText, variant !== "primary" && { color: colors.blue }]}>{children}</Text>}</Pressable>;
}
export function Input({ label, value, onChangeText, secureTextEntry, placeholder }: any) {
  return <View style={{ marginBottom: 14 }}><Text style={styles.label}>{label}</Text><TextInput value={value} onChangeText={onChangeText} secureTextEntry={secureTextEntry} placeholder={placeholder} style={styles.input} /></View>;
}
export function StatCard({ label, value }: { label: string; value: string | number }) {
  return <Card style={{ flex: 1, minHeight: 90 }}><Text style={styles.statLabel}>{label}</Text><Text style={styles.statValue}>{value}</Text></Card>;
}
const styles = StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: 18, borderWidth: 1, borderColor: colors.border, padding: 18 },
  button: { minHeight: 46, borderRadius: 12, backgroundColor: colors.blue, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
  outline: { backgroundColor: "white", borderWidth: 1, borderColor: colors.border },
  ghost: { backgroundColor: "transparent" },
  buttonText: { color: "white", fontWeight: "800", fontSize: 16 },
  label: { color: colors.text, fontWeight: "700", marginBottom: 7 },
  input: { backgroundColor: "white", borderColor: colors.border, borderWidth: 1, borderRadius: 14, padding: 14, fontSize: 16, color: colors.text },
  statLabel: { color: "#66809f", fontWeight: "900", fontSize: 13, textTransform: "uppercase" },
  statValue: { color: colors.text, fontWeight: "900", fontSize: 26, marginTop: 10 }
});
