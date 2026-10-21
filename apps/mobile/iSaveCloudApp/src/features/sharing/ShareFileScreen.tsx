import React from 'react';
import { View, Text } from 'react-native';
import {useI18n} from '../../i18n/I18nProvider';

export default function ShareFileScreen(): React.JSX.Element {
  const {t} = useI18n();
  return (
    <View>
      <Text>{t('m.shareFileScreen.shareFile')}</Text>
    </View>
  );
}
