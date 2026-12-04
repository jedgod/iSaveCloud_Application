import React from 'react';
import {Text, View} from 'react-native';

/** Not available yet: there is no vault storage behind this screen, so it says so instead of implying anything is saved or protected. */
export default function SecureVaultScreen(): React.JSX.Element {
  return (
    <View accessibilityRole="summary" style={{padding: 16, gap: 6}}>
      <Text style={{fontSize: 16, fontWeight: '700'}}>Secure Vault</Text>
      <Text>Coming soon. Nothing can be stored in a vault yet.</Text>
    </View>
  );
}
