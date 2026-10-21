import React from "react";
import { View, Text, StyleSheet } from "react-native";
import { Shield, LogOut } from "lucide-react-native";
import { Button } from "./ui";
import { colors } from "../theme/colors";
export function LogoCard({ showSignOut, onSignOut }: { showSignOut?: boolean; onSignOut?: () => void }) {
  return <View style={styles.card}><View><Text style={styles.logo}>iSaveCloud</Text><Text style={styles.caption}>Secure. Track. Protect.</Text></View>{showSignOut ? <Button variant="outline" onPress={onSignOut}>Sign Out</Button> : <View style={styles.icon}><Shield color="white" size={28} /></View>}</View>;
}
const styles = StyleSheet.create({ card: { backgroundColor: colors.navy, borderRadius: 18, padding: 20, minHeight: 108, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }, logo: { color: "white", fontSize: 30, fontWeight: "900" }, caption: { color: "#c7d9f5", fontSize: 16, marginTop: 6 }, icon: { backgroundColor: colors.blue, height: 54, width: 54, borderRadius: 18, alignItems: "center", justifyContent: "center" } });
