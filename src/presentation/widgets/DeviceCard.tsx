import React from 'react';
import {View, Text, StyleSheet} from 'react-native';
import type {Device} from '../../data/models/Device';

type Props = {
  device: Device;
};

export function DeviceCard({device}: Props): React.JSX.Element {
  return (
    <View style={styles.card}>
      <Text style={styles.title}>{device.name}</Text>
      <Text style={styles.subtitle}>Platform: {device.platform}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderColor: '#d7e2eb',
    borderRadius: 10,
    backgroundColor: '#ffffff',
    padding: 10,
  },
  title: {
    fontSize: 15,
    fontWeight: '600',
    color: '#0f172a',
  },
  subtitle: {
    marginTop: 4,
    fontSize: 13,
    color: '#64748b',
  },
});
