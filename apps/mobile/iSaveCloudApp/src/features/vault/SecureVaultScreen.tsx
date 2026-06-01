import React from 'react';
import { View, Text } from 'react-native';
import { APP_NAME } from '@isavecloud/shared';
import { createCardTitle } from '@isavecloud/ui';

export default function SecureVaultScreen(): React.JSX.Element {
  return (
    <View>
      <Text>{createCardTitle(APP_NAME, 'Secure Vault')}</Text>
    </View>
  );
}
