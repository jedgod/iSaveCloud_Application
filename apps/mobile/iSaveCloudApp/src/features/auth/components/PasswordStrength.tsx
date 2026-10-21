import React, {useMemo} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {useI18n} from '../../../i18n/I18nProvider';

type Props = {password: string};

export function PasswordStrength({password}: Props): React.JSX.Element {
  const {t} = useI18n();
  const result = useMemo(() => {
    const checks = [
      password.length >= 12,
      /[A-Z]/.test(password),
      /[a-z]/.test(password),
      /[0-9]/.test(password),
      /[^A-Za-z0-9]/.test(password),
    ];

    const score = checks.filter(Boolean).length;

    if (score <= 1) return {score, label: t('m.passwordStrength.weak')};
    if (score <= 3) return {score, label: t('web.backup.fair')};
    if (score === 4) return {score, label: t('m.passwordStrength.strong')};
    return {score, label: t('m.passwordStrength.veryStrong')};
  }, [password]);

  return (
    <View style={styles.wrapper}>
      <View style={styles.bars}>
        {[1, 2, 3, 4, 5].map(item => (
          <View key={item} style={[styles.bar, item <= result.score && styles.barActive]} />
        ))}
      </View>

      <Text style={styles.label}>{t('m.passwordStrength.passwordStrength')} {result.label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {marginTop: -8, marginBottom: 16},
  bars: {flexDirection: 'row', gap: 6},
  bar: {flex: 1, height: 5, borderRadius: 3, backgroundColor: '#E3E9F2'},
  barActive: {backgroundColor: '#2878FF'},
  label: {marginTop: 7, color: '#74839A', fontSize: 11, fontWeight: '600'},
});
