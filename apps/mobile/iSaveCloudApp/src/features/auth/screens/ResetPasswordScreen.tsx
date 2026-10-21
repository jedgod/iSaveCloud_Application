import React, {useState} from 'react';
import {Alert} from 'react-native';
import {Controller, useForm} from 'react-hook-form';
import {zodResolver} from '@hookform/resolvers/zod';

import {AuthScreenShell} from '../components/AuthScreenShell';
import {AuthTextField} from '../components/AuthTextField';
import {PrimaryAuthButton} from '../components/PrimaryAuthButton';
import {PasswordStrength} from '../components/PasswordStrength';
import {resetPasswordSchema, type ResetPasswordFormValues} from '../validation/auth.schemas';
import {resetPassword} from '../auth.service';
import {useI18n} from '../../../i18n/I18nProvider';

type Props = {
  email: string;
  resetToken?: string;
  onBack: () => void;
  onReset: () => void;
};

export default function ResetPasswordScreen({email, resetToken, onBack, onReset}: Props): React.JSX.Element {
  const {t} = useI18n();
  const [passwordValue, setPasswordValue] = useState('');

  const {
    control,
    handleSubmit,
    formState: {errors, isSubmitting},
  } = useForm<ResetPasswordFormValues>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: {code: resetToken ?? '', password: '', confirmPassword: ''},
  });

  async function onSubmit(values: ResetPasswordFormValues) {
    try {
      await resetPassword({token: values.code, password: values.password});
      Alert.alert(t('m.resetPasswordScreen.passwordUpdated'), t('m.resetPasswordScreen.youCanNowSignIn'), [
        {text: t('m.createAccountScreen.signIn'), onPress: onReset},
      ]);
    } catch (error) {
      Alert.alert(t('m.resetPasswordScreen.unableToResetPassword'), error instanceof Error ? error.message : t('m.createAccountScreen.pleaseTryAgain'));
    }
  }

  return (
    <AuthScreenShell
      title={t('m.resetPasswordScreen.createANewPassword')}
      subtitle={`Enter the recovery link token sent to ${email} and choose a strong new password.`}
      icon="lock-open-outline"
      onBack={onBack}>
      <Controller
        control={control}
        name="code"
        render={({field: {value, onChange, onBlur}}) => (
          <AuthTextField
            label={t('m.resetPasswordScreen.recoveryLinkToken')}
            icon="key-outline"
            placeholder={t('m.resetPasswordScreen.pasteTheTokenFromYour')}
            value={value}
            onChangeText={onChange}
            onBlur={onBlur}
            error={errors.code?.message}
            autoCapitalize="none"
            autoCorrect={false}
          />
        )}
      />

      <Controller
        control={control}
        name="password"
        render={({field: {value, onChange, onBlur}}) => (
          <AuthTextField
            label={t('m.resetPasswordScreen.newPassword')}
            icon="lock-closed-outline"
            placeholder={t('m.resetPasswordScreen.enterANewPassword')}
            value={value}
            onChangeText={text => {
              onChange(text);
              setPasswordValue(text);
            }}
            onBlur={onBlur}
            error={errors.password?.message}
            isPassword
          />
        )}
      />

      <PasswordStrength password={passwordValue} />

      <Controller
        control={control}
        name="confirmPassword"
        render={({field: {value, onChange, onBlur}}) => (
          <AuthTextField
            label={t('m.resetPasswordScreen.confirmNewPassword')}
            icon="shield-checkmark-outline"
            placeholder={t('m.resetPasswordScreen.reEnterTheNewPassword')}
            value={value}
            onChangeText={onChange}
            onBlur={onBlur}
            error={errors.confirmPassword?.message}
            isPassword
            returnKeyType="done"
            onSubmitEditing={handleSubmit(onSubmit)}
          />
        )}
      />

      <PrimaryAuthButton title={t('m.resetPasswordScreen.updatePassword')} icon="shield-checkmark-outline" loading={isSubmitting} onPress={handleSubmit(onSubmit)} />
    </AuthScreenShell>
  );
}
