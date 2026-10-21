import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {Ionicons} from '@expo/vector-icons';

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

type Props = {icon: IoniconName; title: string};

export function SecurityFeatureChip({icon, title}: Props): React.JSX.Element {
  return (
    <View style={styles.container}>
      <Ionicons name={icon} size={14} color="#F7FBFF" />
      <Text style={styles.text}>{title}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    minHeight: 34,
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 6,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 20,
    backgroundColor: 'rgba(27, 55, 96, 0.62)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  text: {flexShrink: 1, color: '#F7FAFF', fontSize: 9.5, lineHeight: 11.8, fontWeight: '500'},
});
