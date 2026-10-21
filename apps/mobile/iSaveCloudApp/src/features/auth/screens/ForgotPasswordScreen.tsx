import React from 'react';
import {Alert, Pressable, StyleSheet, Text} from 'react-native';
import {Controller, useForm} from 'react-hook-form';
import {zodResolver} from '@hookform/resolvers/zod';

import {AuthScreenShell} from '../components/AuthScreenShell';
import {AuthTextField} from '../components/AuthTextField';
import {PrimaryAuthButton} from '../components/PrimaryAuthButton';
import {forgotPasswordSchema, type ForgotPasswordFormValues} from '../validation/auth.schemas';
import {requestPasswordReset} from '../auth.service';
import {useI18n} from '../../../i18n/I18nProvider';

type Props = {
  onBack: () => void;
  onCodeSent: (input: {email: string; resetToken?: string}) => void;
};

export default function ForgotPasswordScreen({onBack, onCodeSent}: Props): React.JSX.Element {
  const {t} = useI18n();
  const {
    control,
    handleSubmit,
    formState: {errors, isSubmitting},
  } = useForm<ForgotPasswordFormValues>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: {email: ''},
  });

  async function onSubmit(values: ForgotPasswordFormValues) {
    try {
      const result = await requestPasswordReset(values.email);
      Alert.alert(t('m.forgotPasswordScreen.checkYourEmail'), result.message);
      onCodeSent({email: values.email, resetToken: result.resetToken});
    } catch (error) {
      Alert.alert(t('m.forgotPasswordScreen.unableToContinue'), error instanceof Error ? error.message : t('m.createAccountScreen.pleaseTryAgain'));
    }
  }

  return (
    <AuthScreenShell
      title={t('m.forgotPasswordScreen.recoverYourAccount')}
      subtitle={t('m.forgotPasswordScreen.enterYourAccountEmailAnd')}
      icon="refresh-circle-outline"
      onBack={onBack}>
      <Controller
        control={control}
        name="email"
        render={({field: {value, onChange, onBlur}}) => (
          <AuthTextField
            label={t('login.email')}
            icon="mail-outline"
            placeholder={t('auth.emailPlaceholder')}
            value={value}
            onChangeText={onChange}
            onBlur={onBlur}
            error={errors.email?.message}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            onSubmitEditing={handleSubmit(onSubmit)}
          />
        )}
      />

      <PrimaryAuthButton title={t('m.forgotPasswordScreen.sendRecoveryLink')} icon="send-outline" loading={isSubmitting} onPress={handleSubmit(onSubmit)} />

      <Pressable onPress={onBack} style={styles.back}>
        <Text style={styles.backText}>{t('m.forgotPasswordScreen.returnToLogin')}</Text>
      </Pressable>
    </AuthScreenShell>
  );
}

const styles = StyleSheet.create({
  back: {marginTop: 20, alignItems: 'center'},
  backText: {color: '#1760E8', fontSize: 14, fontWeight: '800'},
});
