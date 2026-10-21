import React from 'react';
import {Image, StyleSheet} from 'react-native';
import {useI18n} from '../../../i18n/I18nProvider';

type Props = {compact?: boolean};

export function BrandLogo({compact = false}: Props): React.JSX.Element {
  const {t} = useI18n();
  return (
    <Image
      accessibilityLabel={t('web.register.isavecloud')}
      source={require('../../../../assets/auth/login-brand-v3.png')}
      resizeMode="contain"
      fadeDuration={0}
      style={[styles.image, compact && styles.imageCompact]}
    />
  );
}

const styles = StyleSheet.create({
  image: {width: 202, height: 68},
  imageCompact: {width: 178, height: 60},
});
