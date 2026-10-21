import React, { useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, Pressable } from "react-native";
import { router } from "expo-router";
import { LogoCard } from "../src/components/LogoCard";
import { Button, Input } from "../src/components/ui";
import { registerUser } from "../src/services/session";
import { colors } from "../src/theme/colors";

export default function Register() {
  const [fullName, setFullName] = useState("Jerry Wonder");
  const [email, setEmail] = useState("jwonder@isavecloud.com");
  const [password, setPassword] = useState("Password123!");
  const [loading, setLoading] = useState(false);
  async function submit() {
    try { setLoading(true); await registerUser({ fullName, email, password }); router.replace("/verify-email"); }
    catch (e: any) { Alert.alert("Registration Failed", e?.response?.data?.error ?? e.message ?? "Try again"); }
    finally { setLoading(false); }
  }
  return <ScrollView contentContainerStyle={styles.page}>
    <LogoCard />
    <Text style={styles.title}>Create Account</Text>
    <Text style={styles.subtitle}>Start with a free 30-day Basic trial: 3GB, 1 device, 1 case.</Text>
    <Input label="Full Legal Name" value={fullName} onChangeText={setFullName} />
    <Input label="Email" value={email} onChangeText={setEmail} />
    <Input label="Password" value={password} onChangeText={setPassword} secureTextEntry />
    <Button onPress={submit} loading={loading}>Create Account</Button>
    <Pressable onPress={() => router.push("/login")}><Text style={styles.link}>Already have an account? Login</Text></Pressable>
  </ScrollView>;
}
const styles = StyleSheet.create({ page: { flexGrow: 1, backgroundColor: colors.bg, padding: 24, paddingTop: 70 }, title: { fontSize: 34, fontWeight: "900", color: colors.text, marginTop: 34 }, subtitle: { color: colors.muted, fontSize: 16, marginBottom: 26 }, link: { textAlign: "center", color: colors.blue, marginTop: 20, fontWeight: "800" } });
