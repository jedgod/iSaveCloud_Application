import React from 'react';
import {
  Dimensions,
  Image,
  type ImageSourcePropType,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {LinearGradient} from 'expo-linear-gradient';
import {Ionicons} from '@expo/vector-icons';

import {BrandLogo} from '../components/BrandLogo';
import {useI18n} from '../../../i18n/I18nProvider';

type Props = {
  /** Opens account creation. */
  onGetStarted: () => void;
  /** Opens the sign-in screen. */
  onSignIn: () => void;
};

type IconName = React.ComponentProps<typeof Ionicons>['name'];

const {width: SCREEN_WIDTH} = Dimensions.get('window');
const IS_SMALL = SCREEN_WIDTH < 380;
const TEAL = '#19E3B1';

// Product copy mirrors the website's Features pages. English literals go through tx(), which passes through any text without a translation.
const HIGHLIGHTS: {icon: IconName; title: string; sub: string}[] = [
  {icon: 'server-outline', title: 'Secure Storage', sub: '3 GB free trial'},
  {icon: 'phone-portrait-outline', title: 'Multi-Device', sub: 'Access'},
  {icon: 'shield-checkmark-outline', title: 'Device Protection', sub: '& Recovery'},
  {icon: 'receipt-outline', title: 'Electronic Receipts', sub: '& Ownership'},
];

const FEATURES: {image: ImageSourcePropType; title: string; text: string}[] = [
  {image: require('../../../../assets/landing/cloud.png'), title: 'Cloud Storage', text: 'Store, organize, back up, and share your files securely in the cloud.'},
  {image: require('../../../../assets/landing/device.png'), title: 'Device Protection', text: 'Register, monitor, and manage your phones, tablets, laptops, and more.'},
  {image: require('../../../../assets/landing/receipts.png'), title: 'Electronic Receipts', text: 'Add paper or electronic receipts to prove ownership and protect your devices.'},
  {image: require('../../../../assets/landing/recovery.png'), title: 'Recovery & Protection', text: 'Report and recover lost or stolen devices with guided workflows and evidence.'},
  {image: require('../../../../assets/landing/identity.png'), title: 'Digital Identity & Vault', text: 'Keep your important personal, legal, and ownership documents safe and organized.'},
  {image: require('../../../../assets/landing/security.png'), title: 'Security & Privacy', text: 'Advanced security and privacy controls to keep your data and devices protected.'},
];

const STEPS: {icon: IconName; title: string; text: string}[] = [
  {icon: 'person-add-outline', title: 'Create an account', text: 'Sign up and start your free trial.'},
  {icon: 'sync-outline', title: 'Register & sync', text: 'Add your devices and upload important files.'},
  {icon: 'shield-checkmark-outline', title: 'Protect & manage', text: 'Store receipts, monitor devices, and set controls.'},
  {icon: 'refresh-circle-outline', title: 'Recover if needed', text: 'Report, locate, and recover lost devices.'},
];

export default function LandingScreen({onGetStarted, onSignIn}: Props): React.JSX.Element {
  const {tx} = useI18n();

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" />
      <LinearGradient colors={['#010A22', '#030D33', '#0B0A45']} locations={[0, 0.55, 1]} style={StyleSheet.absoluteFill} />

      <SafeAreaView style={styles.safeArea}>
        <View style={styles.topBar}>
          <BrandLogo compact />
          <Pressable accessibilityRole="button" onPress={onSignIn} hitSlop={8} style={({pressed}) => [styles.signInPill, pressed && styles.pressed]}>
            <Text style={styles.signInText}>{tx('Sign In')}</Text>
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          {/* Hero */}
          <View style={styles.badge}>
            <Ionicons name="shield-checkmark-outline" size={14} color="#C9C2FF" />
            <Text style={styles.badgeText}>{tx('Secure • Private • Always Available')}</Text>
          </View>
          <Text accessibilityRole="header" style={styles.headline}>
            {tx('Your Files. Your Devices.')}
            {'\n'}
            <Text style={styles.headlineAccent}>{tx('Your Control. Always Secure.')}</Text>
          </Text>
          <Text style={styles.lead}>
            {tx('iSaveCloud is your secure digital protection platform for storing files, managing devices, verifying ownership, and preserving important documents.')}
          </Text>
          <Image source={require('../../../../assets/landing/hero.png')} resizeMode="contain" fadeDuration={0} style={styles.heroArt} accessibilityIgnoresInvertColors />

          <View style={styles.highlightGrid}>
            {HIGHLIGHTS.map(item => (
              <View key={item.title} style={styles.highlight}>
                <Ionicons name={item.icon} size={22} color="#7CC8FF" />
                <View style={styles.flex}>
                  <Text style={styles.highlightTitle}>{tx(item.title)}</Text>
                  <Text style={styles.highlightSub}>{tx(item.sub)}</Text>
                </View>
              </View>
            ))}
          </View>

          {/* Platform */}
          <View style={styles.sheet}>
            <Text accessibilityRole="header" style={styles.sheetTitle}>
              {tx('A Complete')} <Text style={styles.sheetAccent}>{tx('Digital Asset Protection')}</Text> {tx('Platform')}
            </Text>
            <Text style={styles.sheetLead}>{tx('More than cloud storage — store, protect, manage, and recover what matters most.')}</Text>

            <View style={styles.featureList}>
              {FEATURES.map(feature => (
                <View key={feature.title} style={styles.featureCard}>
                  <Image source={feature.image} resizeMode="contain" fadeDuration={0} style={styles.featureImage} accessibilityIgnoresInvertColors />
                  <View style={styles.flex}>
                    <Text style={styles.featureTitle}>{tx(feature.title)}</Text>
                    <Text style={styles.featureText}>{tx(feature.text)}</Text>
                  </View>
                </View>
              ))}
            </View>

            <Text accessibilityRole="header" style={[styles.sheetTitle, styles.stepsTitle]}>
              {tx('How')} <Text style={styles.sheetAccent}>iSaveCloud</Text> {tx('Works')}
            </Text>
            <View style={styles.steps}>
              {STEPS.map((step, index) => (
                <View key={step.title} style={styles.step}>
                  <View style={styles.stepIcon}>
                    <Ionicons name={step.icon} size={22} color="#1F6FEB" />
                  </View>
                  <View style={styles.flex}>
                    <Text style={styles.stepTitle}>
                      {index + 1}. {tx(step.title)}
                    </Text>
                    <Text style={styles.stepText}>{tx(step.text)}</Text>
                  </View>
                </View>
              ))}
            </View>

            <View style={styles.trustRow}>
              <Ionicons name="lock-closed-outline" size={16} color="#4A5B78" />
              <Text style={styles.trustText}>{tx('End-to-end encrypted • Two-factor sign-in • Recovery-ready')}</Text>
            </View>
          </View>
        </ScrollView>

        {/* Sticky actions connect the landing page to account creation and sign-in. */}
        <View style={styles.actions}>
          <Pressable accessibilityRole="button" onPress={onGetStarted} style={({pressed}) => [styles.primaryPressable, pressed && styles.pressed]}>
            <LinearGradient colors={['#10E0B0', '#0FB5A3']} start={{x: 0, y: 0}} end={{x: 1, y: 0}} style={styles.primaryButton}>
              <Text style={styles.primaryText}>{tx('Get Started Free')}</Text>
              <Ionicons name="arrow-forward" size={18} color="#03122E" />
            </LinearGradient>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={onSignIn} style={({pressed}) => [styles.secondaryButton, pressed && styles.pressed]}>
            <Text style={styles.secondaryText}>{tx('I already have an account')}</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1, backgroundColor: '#010A22'},
  safeArea: {flex: 1, paddingTop: Platform.OS === 'android' ? StatusBar.currentHeight || 0 : 0},
  flex: {flex: 1},
  pressed: {opacity: 0.85},
  topBar: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 8},
  signInPill: {borderRadius: 999, borderWidth: 1, borderColor: 'rgba(255,255,255,0.5)', paddingHorizontal: 18, paddingVertical: 8},
  signInText: {color: '#FFFFFF', fontSize: 13.5, fontWeight: '700'},
  content: {paddingTop: 14, paddingBottom: 24},
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    marginLeft: 18,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(167,139,250,0.6)',
    backgroundColor: 'rgba(124,92,255,0.15)',
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  badgeText: {color: '#FFFFFF', fontSize: 11.5, fontWeight: '600'},
  headline: {marginTop: 14, marginHorizontal: 18, color: '#FFFFFF', fontSize: IS_SMALL ? 26 : 29, lineHeight: IS_SMALL ? 32 : 35, fontWeight: '800', letterSpacing: -0.5},
  headlineAccent: {color: TEAL},
  lead: {marginTop: 12, marginHorizontal: 18, color: '#D1D9E7', fontSize: IS_SMALL ? 13.5 : 14.5, lineHeight: 21},
  heroArt: {width: '100%', height: SCREEN_WIDTH * 0.5, marginTop: 6},
  highlightGrid: {flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: 18, marginTop: 4, rowGap: 14, columnGap: 12},
  highlight: {flexDirection: 'row', alignItems: 'center', gap: 8, width: '47%'},
  highlightTitle: {color: '#FFFFFF', fontSize: 12.5, fontWeight: '700'},
  highlightSub: {color: '#B8C5D9', fontSize: 11.5},
  sheet: {marginTop: 26, marginHorizontal: 10, borderRadius: 26, backgroundColor: '#F4F7FD', paddingHorizontal: 16, paddingTop: 22, paddingBottom: 18},
  sheetTitle: {color: '#0B1B3F', fontSize: 22, lineHeight: 28, fontWeight: '800', textAlign: 'center'},
  sheetAccent: {color: '#0FA37F'},
  sheetLead: {marginTop: 8, color: '#4A5B78', fontSize: 13.5, lineHeight: 20, textAlign: 'center'},
  featureList: {marginTop: 16, gap: 12},
  featureCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 18,
    backgroundColor: '#FFFFFF',
    padding: 12,
    shadowColor: '#1E3C78',
    shadowOpacity: 0.1,
    shadowRadius: 10,
    shadowOffset: {width: 0, height: 4},
    elevation: 2,
  },
  featureImage: {width: 76, height: 76},
  featureTitle: {color: '#0B1B3F', fontSize: 15.5, fontWeight: '800'},
  featureText: {marginTop: 3, color: '#43526E', fontSize: 12.5, lineHeight: 18},
  stepsTitle: {marginTop: 24},
  steps: {marginTop: 14, gap: 12},
  step: {flexDirection: 'row', alignItems: 'center', gap: 12},
  stepIcon: {width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: '#E6EEFF'},
  stepTitle: {color: '#0B1B3F', fontSize: 14, fontWeight: '800'},
  stepText: {marginTop: 2, color: '#43526E', fontSize: 12.5, lineHeight: 18},
  trustRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 20},
  trustText: {flexShrink: 1, color: '#4A5B78', fontSize: 11.5, textAlign: 'center'},
  actions: {paddingHorizontal: 16, paddingTop: 10, paddingBottom: 12, backgroundColor: 'rgba(1,10,34,0.96)', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.12)', gap: 8},
  primaryPressable: {borderRadius: 999, overflow: 'hidden'},
  primaryButton: {flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 14},
  primaryText: {color: '#03122E', fontSize: 15.5, fontWeight: '800'},
  secondaryButton: {alignItems: 'center', paddingVertical: 10},
  secondaryText: {color: '#FFFFFF', fontSize: 14, fontWeight: '700'},
});
