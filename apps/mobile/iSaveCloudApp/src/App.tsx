import React from 'react';
import {SafeAreaView, ScrollView, StatusBar, StyleSheet, Text, View} from 'react-native';
import RegisterDeviceScreen from './features/devices/RegisterDeviceScreen';

export default function App(): React.JSX.Element {
  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <Text style={styles.logo}>iSaveCloud</Text>
          <Text style={styles.subtitle}>Secure. Track. Protect.</Text>
        </View>
        <RegisterDeviceScreen />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#eef4ff',
  },
  content: {
    padding: 20,
    gap: 16,
  },
  header: {
    borderRadius: 18,
    backgroundColor: '#0f2a5f',
    padding: 20,
  },
  logo: {
    color: '#ffffff',
    fontSize: 28,
    fontWeight: '800',
  },
  subtitle: {
    color: '#cfe0ff',
    fontSize: 14,
    marginTop: 4,
  },
});
