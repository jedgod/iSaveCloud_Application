import React from 'react';
import {Text, View} from 'react-native';

/** Not available yet: file sharing has no server-side links, permissions or revocation behind it, so no link is offered. */
export default function ShareFileScreen(): React.JSX.Element {
  return (
    <View accessibilityRole="summary" style={{padding: 16, gap: 6}}>
      <Text style={{fontSize: 16, fontWeight: '700'}}>Share a file</Text>
      <Text>Coming soon. File sharing is not available yet, and no links are created.</Text>
    </View>
  );
}
