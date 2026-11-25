import React, {type PropsWithChildren} from 'react';
import {
  KeyboardAvoidingView,
  Image,
  Platform,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {LinearGradient} from 'expo-linear-gradient';
import {Ionicons} from '@expo/vector-icons';
import {StepProgress} from './StepProgress';
import {useI18n} from '../../../i18n/I18nProvider';

type Props = PropsWithChildren<{
  step: number;
  totalSteps?: number;
  title: string;
  subtitle: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
}>;

export function OnboardingShell({step, totalSteps = 7, title, subtitle, icon, children}: Props): React.JSX.Element {
  const {t} = useI18n();
  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" />

      <LinearGradient colors={['#031A39', '#020B18', '#061832']} style={StyleSheet.absoluteFill} />

      <View pointerEvents="none" style={styles.decorTop} />
      <View pointerEvents="none" style={styles.decorBottom} />

      <SafeAreaView style={styles.safe}>
        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={[styles.scroll, {paddingTop: (Platform.OS === 'android' ? StatusBar.currentHeight ?? 24 : 0) + 8}]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <View style={styles.logoWrap}>
              <Image
                accessibilityLabel={t('m.registerDeviceScreen.isavecloudSecureTrustedRecovered')}
                resizeMode="contain"
                source={require('../../../../assets/branding/isavecloud-logo.png')}
                style={styles.logo}
              />
            </View>
            <StepProgress current={step} total={totalSteps} />

            <View style={styles.heading}>
              <LinearGradient colors={['#2878FF', '#41C7FF']} style={styles.iconWrap}>
                <Ionicons name={icon} size={22} color="#FFFFFF" />
              </LinearGradient>

              <Text style={styles.title}>{title}</Text>
              <Text style={styles.subtitle}>{subtitle}</Text>
            </View>

            <View style={styles.card}>{children}</View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1, backgroundColor: '#020B18'},
  safe: {flex: 1},
  flex: {flex: 1},
  scroll: {flexGrow: 1, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 20},
  logoWrap: {alignItems: 'center', marginBottom: 6},
  logo: {width: 168, height: 56, borderRadius: 10},
  decorTop: {
    position: 'absolute',
    top: -95,
    right: -90,
    width: 280,
    height: 280,
    borderRadius: 140,
    backgroundColor: 'rgba(34, 104, 225, 0.18)',
  },
  decorBottom: {
    position: 'absolute',
    bottom: -120,
    left: -100,
    width: 280,
    height: 280,
    borderRadius: 140,
    backgroundColor: 'rgba(15, 151, 180, 0.12)',
  },
  heading: {alignItems: 'center', marginTop: 12, marginBottom: 12},
  iconWrap: {width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center'},
  title: {marginTop: 8, color: '#FFFFFF', fontSize: 20, lineHeight: 25, fontWeight: '900', textAlign: 'center'},
  subtitle: {marginTop: 4, maxWidth: 340, color: '#B9C7DA', fontSize: 13, lineHeight: 18, textAlign: 'center'},
  card: {
    padding: 16,
    borderRadius: 22,
    backgroundColor: '#FFFFFF',
    shadowColor: '#000000',
    shadowOpacity: 0.26,
    shadowRadius: 22,
    shadowOffset: {width: 0, height: 12},
    elevation: 12,
  },
});
