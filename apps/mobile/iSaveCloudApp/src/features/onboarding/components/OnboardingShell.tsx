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
          <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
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
                <Ionicons name={icon} size={32} color="#FFFFFF" />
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
  scroll: {flexGrow: 1, paddingHorizontal: 20, paddingTop: 18, paddingBottom: 32},
  logoWrap: {alignItems: 'center', marginBottom: 16},
  logo: {width: 300, height: 100, borderRadius: 14},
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
  heading: {alignItems: 'center', marginTop: 28, marginBottom: 22},
  iconWrap: {width: 68, height: 68, borderRadius: 34, alignItems: 'center', justifyContent: 'center'},
  title: {marginTop: 16, color: '#FFFFFF', fontSize: 25, lineHeight: 30, fontWeight: '900', textAlign: 'center'},
  subtitle: {marginTop: 9, maxWidth: 340, color: '#B9C7DA', fontSize: 14, lineHeight: 21, textAlign: 'center'},
  card: {
    padding: 22,
    borderRadius: 30,
    backgroundColor: '#FFFFFF',
    shadowColor: '#000000',
    shadowOpacity: 0.26,
    shadowRadius: 22,
    shadowOffset: {width: 0, height: 12},
    elevation: 12,
  },
});
