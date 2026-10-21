import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {Ionicons} from '@expo/vector-icons';
import {useI18n} from '../../i18n/I18nProvider';

export function IndustrialLogo(): React.JSX.Element {
  const {t} = useI18n();
  return (
    <View style={styles.row} accessibilityLabel={t('web.register.isavecloud')}>
      <View style={styles.mark}>
        <Ionicons name="cloud-outline" size={45} color="#2E78FF" />
        <View style={styles.shield}>
          <Ionicons name="shield-checkmark" size={25} color="#55C8FF" />
        </View>
      </View>
      <Text style={styles.wordmark}>{t('web.login.isave')}<Text style={styles.blue}>{t('web.login.cloud')}</Text></Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {alignItems: 'center', flexDirection: 'row'},
  mark: {height: 45, justifyContent: 'center', width: 48},
  shield: {alignItems: 'center', bottom: 5, left: 12, position: 'absolute'},
  wordmark: {color: '#F8FAFF', fontSize: 27, fontWeight: '900', letterSpacing: -0.9, marginLeft: 8},
  blue: {color: '#2F73FF'},
});
