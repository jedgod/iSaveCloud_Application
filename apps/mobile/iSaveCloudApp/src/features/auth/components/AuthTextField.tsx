import React, {forwardRef, useState} from 'react';
import {Pressable, StyleSheet, Text, TextInput, type TextInputProps, View} from 'react-native';
import {Ionicons} from '@expo/vector-icons';
import {useI18n} from '../../../i18n/I18nProvider';

type Props = TextInputProps & {
  label: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  error?: string;
  isPassword?: boolean;
};

export const AuthTextField = forwardRef<TextInput, Props>(function AuthTextField(
  {label, icon, error, isPassword = false, style, ...props},
  ref,
) {
  const {t} = useI18n();
  const [showPassword, setShowPassword] = useState(false);

  return (
    <View style={styles.group}>
      <Text style={styles.label}>{label}</Text>

      <View style={[styles.inputWrap, error ? styles.inputWrapError : null]}>
        <Ionicons name={icon} size={22} color="#7A889F" />

        <TextInput
          ref={ref}
          secureTextEntry={isPassword && !showPassword}
          placeholderTextColor="#8A96AA"
          style={[styles.input, style]}
          {...props}
        />

        {isPassword ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={showPassword ? t('login.hidePassword') : t('login.showPassword')}
            onPress={() => setShowPassword(current => !current)}
            hitSlop={10}
            style={styles.eye}>
            <Ionicons name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={21} color="#66758D" style={styles.eyeIcon} />
          </Pressable>
        ) : null}
      </View>

      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
});

const styles = StyleSheet.create({
  group: {marginBottom: 14},
  label: {marginBottom: 8, color: '#17355E', fontSize: 14, fontWeight: '800'},
  inputWrap: {
    minHeight: 55,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.2,
    borderColor: '#D4DDEB',
    borderRadius: 13,
    backgroundColor: '#FFFFFF',
  },
  inputWrapError: {borderColor: '#DF4B4B'},
  input: {flex: 1, minHeight: 53, marginLeft: 12, color: '#132B4D', fontSize: 15, fontWeight: '500'},
  eye: {width: 38, height: 38, alignItems: 'center', justifyContent: 'center'},
  eyeIcon: {marginTop: -1},
  error: {marginTop: 6, color: '#DF4B4B', fontSize: 12, fontWeight: '600'},
});
