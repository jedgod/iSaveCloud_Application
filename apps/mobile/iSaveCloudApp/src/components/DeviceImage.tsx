import React, {useEffect, useState} from 'react';
import {Image, StyleSheet, View} from 'react-native';
import {loadDeviceImage} from '../services/deviceImage.service';

/**
 * A representative illustration for one of the signed-in user's devices (an approved catalog image for the model, otherwise a drawn generic phone).
 * It is an illustration, not proof of ownership, and says so to screen readers. The catalog bytes are held in memory only (see deviceImage.service).
 */
export function DeviceImage({deviceId, size = 56, computer = false, width, height, fallback}: {deviceId: string; size?: number; computer?: boolean; width?: number; height?: number; fallback?: React.ReactNode}): React.JSX.Element {
  const [uri, setUri] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setUri(null);
    if (deviceId) {
      loadDeviceImage(deviceId).then(result => { if (alive) setUri(result.kind === 'catalog' ? result.uri : null); }).catch(() => { if (alive) setUri(null); });
    }
    return () => { alive = false; };
  }, [deviceId]);
  if (uri) {
    return <Image accessibilityLabel="Representative device illustration" source={{uri}} style={{width: width ?? size, height: height ?? size}} resizeMode="contain" onError={() => setUri(null)} />;
  }
  if (fallback) return <>{fallback}</>;
  return (
    <View accessibilityLabel="Representative device illustration" style={[styles.generic, computer ? styles.computer : styles.phone, {height: size, width: computer ? size : Math.round(size * 0.58)}]} />
  );
}

const styles = StyleSheet.create({
  generic: {borderColor: '#9cb9d1', borderWidth: 3, backgroundColor: '#26364b'},
  phone: {borderRadius: 9},
  computer: {borderRadius: 4},
});
