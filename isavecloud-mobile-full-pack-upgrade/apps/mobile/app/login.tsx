import React, { useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, Pressable } from "react-native";
import { router } from "expo-router";
import { LoginIcon } from "lucide-react-native";
import { LogoCard } from "../src/components/LogoCard";
import { Button, Input } from "../src/components/ui";
import { loginUser } from "../src/services/session";
import { colors } from "../src/theme/colors";

export default function Login() {
  const [email, setEmail] = useState("jwonder@isavecloud.com");
  const [password, setPassword] = useState("Password123!");
  const [loading, setLoading] = useState(false);

  async function submit() {
    try {
      setLoading(true);
      await loginUser({ email, password });
      router.replace("/(tabs)/dashboard");
    } catch (e: any) {
      Alert.alert("Login Failed", e?.response?.data?.error ?? e.message ?? "Try again");
    } finally {
      setLoading(false);
    }
  }

  return <ScrollView contentContainerStyle={styles.page}>
    <LogoCard />
    <Text style={styles.title}>Welcome Back</Text>
    <Text style={styles.subtitle}>Sign in to manage your secured recovery devices.</Text>
    <Input label="Email" value={email} onChangeText={setEmail} />
    <Input label="Password" value={password} onChangeText={setPassword} secureTextEntry />
    <Button onPress={submit} loading={loading}>Login</Button>
    <Pressable onPress={() => router.push("/register")}><Text style={styles.link}>Create new account</Text></Pressable>
  </ScrollView>;
}
const styles = StyleSheet.create({ page: { flexGrow: 1, backgroundColor: colors.bg, padding: 24, paddingTop: 70 }, title: { fontSize: 34, fontWeight: "900", color: colors.text, marginTop: 34 }, subtitle: { color: colors.muted, fontSize: 16, marginBottom: 26 }, link: { textAlign: "center", color: colors.blue, marginTop: 20, fontWeight: "800" } });
