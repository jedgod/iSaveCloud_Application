import React, {useRef} from 'react';
import {
  Alert,
  Dimensions,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {LinearGradient} from 'expo-linear-gradient';
import {Ionicons} from '@expo/vector-icons';
import {Controller, useForm} from 'react-hook-form';
import {zodResolver} from '@hookform/resolvers/zod';

import {BrandLogo} from '../components/BrandLogo';
import {SecurityFeatureChip} from '../components/SecurityFeatureChip';
import {StatCard} from '../components/StatCard';
import {AuthBottomNav} from '../components/AuthBottomNav';
import {AuthTextField} from '../components/AuthTextField';
import {PrimaryAuthButton} from '../components/PrimaryAuthButton';
import {loginSchema, type LoginFormValues} from '../validation/auth.schemas';
import {login, type MfaMethod} from '../auth.service';
import {useI18n} from '../../../i18n/I18nProvider';
import type {AuthSession} from '../types';

const {width: SCREEN_WIDTH} = Dimensions.get('window');
const IS_SMALL = SCREEN_WIDTH < 380;

type MfaChallenge = {
  challengeToken: string;
  challengeExpiresInSeconds: number;
  allowedMethods: MfaMethod[];
  pushChallengeId?: string;
};

type Props = {
  onAuthenticated: (session: AuthSession) => void;
  onMfaRequired: (challenge: MfaChallenge) => void;
  onNavigateCreate: () => void;
  onNavigateForgot: () => void;
};

export default function LoginScreen({onAuthenticated, onMfaRequired, onNavigateCreate, onNavigateForgot}: Props): React.JSX.Element {
  const {t} = useI18n();
  const passwordRef = useRef<TextInput>(null);

  const {
    control,
    handleSubmit,
    setError,
    formState: {errors, isSubmitting},
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: {email: '', password: ''},
    mode: 'onTouched',
  });

  async function onSubmit(values: LoginFormValues) {
    Keyboard.dismiss();

    try {
      const result = await login(values);

      if (result.requiresMfa) {
        onMfaRequired({
          challengeToken: result.challengeToken,
          challengeExpiresInSeconds: result.challengeExpiresInSeconds,
          allowedMethods: result.allowedMethods,
          pushChallengeId: result.pushChallengeId,
        });
        return;
      }

      onAuthenticated(result.session);
    } catch (error) {
      const message = error instanceof Error ? error.message : t('auth.loginFailed');
      setError('password', {message});
      Alert.alert(t('auth.unableToSignIn'), message);
    }
  }

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" />

      <LinearGradient colors={['#010A22', '#020C1C', '#03152C']} locations={[0, 0.56, 1]} style={StyleSheet.absoluteFill} />

      <View pointerEvents="none" style={styles.decorTopRight} />
      <View pointerEvents="none" style={styles.decorBottomLeft} />

      <SafeAreaView style={styles.safeArea}>
        <KeyboardAvoidingView style={styles.keyboardAvoider} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}>
            <View style={styles.hero}>
              <View style={styles.heroTopRow}>
                <View style={styles.heroCopy}>
                  <BrandLogo compact={IS_SMALL} />
                  <Text style={styles.heroSubtitle}>
                    {t('auth.heroSubtitle')}
                  </Text>
                </View>

                <View style={styles.cloudArtwork} pointerEvents="none">
                  <Image
                    source={require('../../../../assets/auth/login-shield-cloud-v3.png')}
                    resizeMode="contain"
                    fadeDuration={0}
                    style={styles.heroArtworkImage}
                  />
                </View>
              </View>

              <View style={styles.featureRow}>
                <SecurityFeatureChip icon="shield-checkmark-outline" title={t('m.loginScreen.aes256Encryption')} />
                <SecurityFeatureChip icon="scan-circle-outline" title={t('m.loginScreen.deviceRecovery')} />
                <SecurityFeatureChip icon="wifi-outline" title={t('m.loginScreen.offlineReady')} />
              </View>

              <View style={styles.statsRow}>
                <StatCard icon="shield-checkmark-outline" value="99.9%" label={t('m.loginScreen.protectedSessions')} />
                <StatCard icon="locate-outline" value="24/7" label={t('m.loginScreen.recoveryVisibility')} variant="green" />
              </View>
            </View>

            <View style={styles.formCard}>
              <View style={styles.tabs}>
                <View accessibilityRole="tab" accessibilityState={{selected: true}} style={styles.tabPressable}>
                  <LinearGradient colors={['#2878FF', '#1759EE']} style={styles.activeTab}>
                    <Text style={styles.activeTabText}>{t('auth.login')}</Text>
                  </LinearGradient>
                </View>

                <Pressable accessibilityRole="tab" onPress={onNavigateCreate} style={[styles.tabPressable, styles.inactiveTab]}>
                  <Text style={styles.inactiveTabText}>{t('auth.createAccount')}</Text>
                </Pressable>
              </View>

              <View style={styles.fieldGroup}>
                <Controller
                  control={control}
                  name="email"
                  render={({field: {onChange, onBlur, value}}) => (
                    <AuthTextField
                      label={t('auth.emailLabel')}
                      icon="mail-outline"
                      placeholder={t('auth.emailPlaceholder')}
                      value={value}
                      onChangeText={onChange}
                      onBlur={onBlur}
                      error={errors.email?.message}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      textContentType="emailAddress"
                      autoComplete="email"
                      returnKeyType="next"
                      onSubmitEditing={() => passwordRef.current?.focus()}
                    />
                  )}
                />
              </View>

              <View style={styles.fieldGroup}>
                <Controller
                  control={control}
                  name="password"
                  render={({field: {onChange, onBlur, value}}) => (
                    <AuthTextField
                      ref={passwordRef}
                      label={t('auth.passwordLabel')}
                      icon="lock-closed-outline"
                      placeholder={t('auth.passwordPlaceholder')}
                      value={value}
                      onChangeText={onChange}
                      onBlur={onBlur}
                      error={errors.password?.message}
                      isPassword
                      textContentType="password"
                      autoComplete="password"
                      returnKeyType="done"
                      onSubmitEditing={handleSubmit(onSubmit)}
                    />
                  )}
                />

                <Pressable onPress={onNavigateForgot} hitSlop={8} style={styles.forgotRow}>
                  <Text style={styles.forgotText}>{t('auth.forgot')}</Text>
                </Pressable>
              </View>

              <PrimaryAuthButton title={t('auth.login')} icon="lock-closed-outline" loading={isSubmitting} onPress={handleSubmit(onSubmit)} />

              <View style={styles.dividerRow}>
                <View style={styles.divider} />
                <Text style={styles.dividerText}>{t('auth.orContinueWith')}</Text>
                <View style={styles.divider} />
              </View>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('auth.continueGoogle')}
                onPress={() => Alert.alert(t('m.loginScreen.googleSignIn'), t('m.loginScreen.connectYourGoogleOauthFlow'))}
                style={({pressed}) => [styles.socialButton, pressed && styles.socialPressed]}>
                <View accessibilityElementsHidden style={styles.googleMark}>
                  <Text style={styles.googlePiece}>{t('web.login.g')}</Text>
                  <View style={styles.googleBar} />
                </View>
                <Text style={styles.socialText}>{t('auth.continueGoogle')}</Text>
              </Pressable>

              {Platform.OS === 'ios' ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('auth.continueApple')}
                  onPress={() => Alert.alert(t('m.loginScreen.appleSignIn'), t('m.loginScreen.connectYourAppleOauthFlow'))}
                  style={({pressed}) => [styles.socialButton, pressed && styles.socialPressed]}>
                  <Ionicons name="logo-apple" size={23} color="#050505" />
                  <Text style={styles.socialText}>{t('auth.continueApple')}</Text>
                </Pressable>
              ) : null}

              <View style={styles.securityNote}>
                <Ionicons name="lock-closed-outline" size={13} color="#A4B1C5" />
                <Text style={styles.securityNoteText}>{t('auth.e2eProtected')}</Text>
                <Text style={styles.securityDot}>{'\u2022'}</Text>
                <Text style={styles.securityNoteText}>{t('auth.recoverySignIn')}</Text>
              </View>
            </View>
          </ScrollView>

          <AuthBottomNav active="login" />
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1, backgroundColor: '#010A22'},
  safeArea: {flex: 1},
  keyboardAvoider: {flex: 1},
  scrollContent: {paddingTop: Platform.OS === 'android' ? 22 : 8, paddingHorizontal: 12, paddingBottom: 18},
  decorTopRight: {
    position: 'absolute',
    top: -60,
    right: -70,
    width: 230,
    height: 215,
    borderRadius: 115,
    backgroundColor: 'rgba(21, 68, 138, 0.10)',
    transform: [{rotate: '11deg'}],
  },
  decorBottomLeft: {
    position: 'absolute',
    left: -120,
    bottom: 100,
    width: 240,
    height: 240,
    borderRadius: 120,
    backgroundColor: 'rgba(4, 92, 121, 0.20)',
  },
  hero: {paddingHorizontal: 12, gap: 12},
  heroTopRow: {flexDirection: 'row', alignItems: 'center', minHeight: IS_SMALL ? 150 : 172},
  heroCopy: {flex: 1.16, zIndex: 2},
  heroSubtitle: {marginTop: 13, color: '#D1D9E7', fontSize: IS_SMALL ? 11 : 12.5, lineHeight: IS_SMALL ? 17.5 : 19, letterSpacing: 0.05},
  cloudArtwork: {flex: 0.84, alignItems: 'center', justifyContent: 'center', marginRight: -20, marginTop: 12},
  heroArtworkImage: {width: IS_SMALL ? 188 : 208, height: IS_SMALL ? 126 : 140},
  featureRow: {flexDirection: 'row', gap: 7},
  statsRow: {flexDirection: 'row', gap: 10, marginTop: 8},
  formCard: {
    marginTop: 14,
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 20,
    borderRadius: 28,
    backgroundColor: '#FFFFFF',
    shadowColor: '#000000',
    shadowOpacity: 0.22,
    shadowRadius: 22,
    shadowOffset: {width: 0, height: 12},
    elevation: 12,
  },
  tabs: {height: 50, flexDirection: 'row', padding: 3, borderRadius: 14, backgroundColor: '#F0F3F9'},
  tabPressable: {flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 14, overflow: 'hidden'},
  activeTab: {width: '100%', height: '100%', alignItems: 'center', justifyContent: 'center', borderRadius: 14},
  activeTabText: {color: '#FFFFFF', fontSize: 15, fontWeight: '800'},
  inactiveTab: {backgroundColor: '#EEF1F7'},
  inactiveTabText: {color: '#17345E', fontSize: 14, fontWeight: '800'},
  fieldGroup: {marginTop: 16},
  forgotRow: {alignSelf: 'flex-end', marginTop: -10, marginBottom: 2},
  forgotText: {color: '#1261E9', fontSize: 13.5, fontWeight: '700'},
  dividerRow: {marginVertical: 14, flexDirection: 'row', alignItems: 'center', gap: 14},
  divider: {flex: 1, height: 1, backgroundColor: '#E0E6F0'},
  dividerText: {color: '#697790', fontSize: 13, fontWeight: '600'},
  socialButton: {
    minHeight: 48,
    marginBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    borderRadius: 13,
    borderWidth: 1.2,
    borderColor: '#D9E0EA',
    backgroundColor: '#FFFFFF',
  },
  socialPressed: {backgroundColor: '#F5F8FC'},
  socialText: {color: '#111111', fontSize: 14, fontWeight: '700'},
  googleMark: {width: 22, height: 22, alignItems: 'center', justifyContent: 'center'},
  googlePiece: {color: '#4285F4', fontSize: 22, lineHeight: 24, fontWeight: '900'},
  googleBar: {position: 'absolute', right: 1, width: 9, height: 4, backgroundColor: '#34A853'},
  securityNote: {marginTop: 9, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: 6},
  securityNoteText: {color: '#77859B', fontSize: 11, fontWeight: '600'},
  securityDot: {color: '#A9B4C3', fontSize: 12},
});
