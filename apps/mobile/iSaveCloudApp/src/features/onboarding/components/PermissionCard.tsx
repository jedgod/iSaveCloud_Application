import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {Ionicons} from '@expo/vector-icons';
import {useI18n} from '../../../i18n/I18nProvider';

type Props = {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  description: string;
  granted: boolean;
  loading?: boolean;
  onPress: () => void;
};

export function PermissionCard({icon, title, description, granted, loading, onPress}: Props): React.JSX.Element {
  const {t} = useI18n();
  return (
    <View style={styles.card}>
      <View style={styles.iconWrap}>
        <Ionicons name={icon} size={23} color="#2878FF" />
      </View>

      <View style={styles.copy}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.description}>{description}</Text>
      </View>

      <Pressable onPress={onPress} disabled={granted || loading} style={[styles.action, granted && styles.actionGranted]}>
        <Text style={[styles.actionText, granted && styles.actionTextGranted]}>
          {granted ? t('m.permissionCard.granted') : loading ? '...' : t('m.permissionCard.allow')}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginBottom: 14,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#DCE5F0',
    borderRadius: 20,
    backgroundColor: '#FBFCFE',
  },
  iconWrap: {width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: '#EAF2FF'},
  copy: {flex: 1, marginHorizontal: 12},
  title: {color: '#17355E', fontSize: 14.5, fontWeight: '900'},
  description: {marginTop: 4, color: '#728198', fontSize: 11.5, lineHeight: 16},
  action: {paddingHorizontal: 12, paddingVertical: 9, borderRadius: 12, backgroundColor: '#2878FF'},
  actionGranted: {backgroundColor: '#E7F8EF'},
  actionText: {color: '#FFFFFF', fontSize: 12, fontWeight: '800'},
  actionTextGranted: {color: '#188B55'},
});
