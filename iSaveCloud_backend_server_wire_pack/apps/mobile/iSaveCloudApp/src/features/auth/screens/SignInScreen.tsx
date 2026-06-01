import React, { useState } from "react";
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { login } from "../services/authApi";

export default function SignInScreen() {
  const [email, setEmail] = useState("demo@isavecloud.com");
  const [password, setPassword] = useState("Password123!");

  async function submit() {
    try {
      const user = await login(email, password);
      Alert.alert("Signed in", `Welcome ${user.email}`);
    } catch (error: any) {
      Alert.alert("Login failed", error?.response?.data?.message || "Try again");
    }
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title}>iSaveCloud</Text>
      <Text style={styles.subtitle}>Secure cloud drive + private vault</Text>
      <TextInput style={styles.input} value={email} onChangeText={setEmail} placeholder="Email" autoCapitalize="none" />
      <TextInput style={styles.input} value={password} onChangeText={setPassword} placeholder="Password" secureTextEntry />
      <Pressable style={styles.button} onPress={submit}>
        <Text style={styles.buttonText}>Sign In</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: "center", padding: 24, backgroundColor: "#020617" },
  title: { fontSize: 34, fontWeight: "800", color: "white" },
  subtitle: { marginTop: 8, marginBottom: 24, color: "#94a3b8" },
  input: { backgroundColor: "white", borderRadius: 16, padding: 14, marginTop: 12 },
  button: { backgroundColor: "#2563eb", borderRadius: 16, padding: 16, alignItems: "center", marginTop: 20 },
  buttonText: { color: "white", fontWeight: "700" }
});
