import { Tabs } from "expo-router";
import { Home, ShieldCheck, Smartphone, RotateCcw, Users, FileText, Settings, Headphones } from "lucide-react-native";
import { colors } from "../../src/theme/colors";

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.blue,
        tabBarInactiveTintColor: "#6b7c93",
        tabBarStyle: {
          height: 68,
          paddingBottom: 8,
          paddingTop: 8,
          borderTopColor: colors.border,
          backgroundColor: "white",
        },
        tabBarLabelStyle: { fontWeight: "700", fontSize: 11 },
      }}
    >
      <Tabs.Screen name="dashboard" options={{ title: "Dashboard", tabBarIcon: ({ color }) => <Home color={color} size={22} /> }} />
      <Tabs.Screen name="register-device" options={{ title: "Register", tabBarIcon: ({ color }) => <ShieldCheck color={color} size={22} /> }} />
      <Tabs.Screen name="my-devices" options={{ title: "Devices", tabBarIcon: ({ color }) => <Smartphone color={color} size={22} /> }} />
      <Tabs.Screen name="recovery" options={{ title: "Recovery", tabBarIcon: ({ color }) => <RotateCcw color={color} size={22} /> }} />
      <Tabs.Screen name="family" options={{ title: "Family", tabBarIcon: ({ color }) => <Users color={color} size={22} /> }} />
      <Tabs.Screen name="activity" options={{ title: "Activity", tabBarIcon: ({ color }) => <FileText color={color} size={22} /> }} />
      <Tabs.Screen name="settings" options={{ title: "Settings", tabBarIcon: ({ color }) => <Settings color={color} size={22} /> }} />
      <Tabs.Screen name="support" options={{ title: "Support", tabBarIcon: ({ color }) => <Headphones color={color} size={22} /> }} />
    </Tabs>
  );
}
