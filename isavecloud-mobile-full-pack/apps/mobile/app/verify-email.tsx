import React from "react";
import { View, Text, StyleSheet } from "react-native";
import { MailCheck } from "lucide-react-native";
import { router } from "expo-router";
import { Button } from "../src/components/ui";
import { colors } from "../src/theme/colors";
export default function VerifyEmail() { return <View style={styles.page}><MailCheck size={78} color={colors.blue} /><Text style={styles.title}>Verify Email</Text><Text style={styles.text}>A verification link has been sent. For this local dev pack, email is auto-verified so you can continue to login.</Text><Button onPress={() => router.replace("/login")}>Go to Login</Button></View>; }
const styles = StyleSheet.create({ page: { flex: 1, backgroundColor: colors.bg, padding: 30, alignItems: "center", justifyContent: "center" }, title: { fontSize: 32, fontWeight: "900", color: colors.text, marginTop: 20 }, text: { color: colors.muted, textAlign: "center", lineHeight: 24, marginVertical: 22 } });
