import React, {useEffect, useState} from 'react';
import {ActivityIndicator, StyleSheet, View} from 'react-native';

import MfaEnrollmentScreen from './MfaEnrollmentScreen';
import MfaManageScreen from './MfaManageScreen';
import {getMfaStatus} from '../mfa.service';

type Props = {
  token: string;
  onBack: () => void;
  onChanged: () => void;
};

export default function MfaSettingsScreen({token, onBack, onChanged}: Props): React.JSX.Element {
  const [enabled, setEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    getMfaStatus(token)
      .then(status => setEnabled(status.enabled))
      .catch(() => setEnabled(false));
  }, [token]);

  if (enabled === null) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color="#2878FF" />
      </View>
    );
  }

  if (enabled) {
    return <MfaManageScreen token={token} onBack={onBack} onDisabled={onChanged} />;
  }

  return <MfaEnrollmentScreen token={token} onBack={onBack} onEnabled={onChanged} />;
}

const styles = StyleSheet.create({
  loading: {flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#020B18'},
});
