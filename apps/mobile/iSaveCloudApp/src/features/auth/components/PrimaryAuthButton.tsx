import React from 'react';
import {ActivityIndicator, Pressable, StyleSheet, Text} from 'react-native';
import {LinearGradient} from 'expo-linear-gradient';
import {Ionicons} from '@expo/vector-icons';

type Props = {
  title: string;
  icon?: React.ComponentProps<typeof Ionicons>['name'];
  loading?: boolean;
  disabled?: boolean;
  onPress: () => void;
};

export function PrimaryAuthButton({
  title,
  icon = 'arrow-forward',
  loading = false,
  disabled = false,
  onPress,
}: Props): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={loading || disabled}
      onPress={onPress}
      style={({pressed}) => [styles.pressable, pressed && styles.pressed, (loading || disabled) && styles.disabled]}>
      <LinearGradient colors={['#377BFF', '#1658EE']} style={styles.button}>
        {loading ? (
          <ActivityIndicator color="#FFFFFF" />
        ) : (
          <>
            <Ionicons name={icon} size={20} color="#FFFFFF" />
            <Text style={styles.text}>{title}</Text>
          </>
        )}
      </LinearGradient>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pressable: {
    marginTop: 6,
    borderRadius: 14,
    overflow: 'hidden',
    shadowColor: '#1760E8',
    shadowOpacity: 0.3,
    shadowRadius: 12,
    shadowOffset: {width: 0, height: 7},
    elevation: 8,
  },
  button: {
    minHeight: 54,
    paddingHorizontal: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    borderRadius: 14,
  },
  text: {color: '#FFFFFF', fontSize: 16, fontWeight: '900'},
  pressed: {opacity: 0.85, transform: [{scale: 0.995}]},
  disabled: {opacity: 0.58},
});
