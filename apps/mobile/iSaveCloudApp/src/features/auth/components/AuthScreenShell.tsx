import React, {type PropsWithChildren} from 'react';
import {
  KeyboardAvoidingView,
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
import {useI18n} from '../../../i18n/I18nProvider';

type Props = PropsWithChildren<{
  title: string;
  subtitle: string;
  icon?: React.ComponentProps<typeof Ionicons>['name'];
  onBack?: () => void;
}>;

export function AuthScreenShell({title, subtitle, icon = 'shield-checkmark-outline', onBack, children}: Props): React.JSX.Element {
  const {t} = useI18n();
  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" />

      <LinearGradient colors={['#031A39', '#020B18', '#03152C']} style={StyleSheet.absoluteFill} />

      <View pointerEvents="none" style={styles.decorOne} />
      <View pointerEvents="none" style={styles.decorTwo} />

      <SafeAreaView style={styles.safeArea}>
        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}>
            {onBack ? (
              <Pressable accessibilityRole="button" onPress={onBack} style={styles.backButton}>
                <Ionicons name="chevron-back" size={18} color="#EAF2FF" />
                <Text style={styles.backText}>{t('web.advanced.back')}</Text>
              </Pressable>
            ) : null}

            <View style={styles.heading}>
              <LinearGradient colors={['#2A76FF', '#45C8FF']} style={styles.headingIcon}>
                <Ionicons name={icon} size={30} color="#FFFFFF" />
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
  flex: {flex: 1},
  safeArea: {flex: 1, paddingTop: Platform.OS === 'android' ? StatusBar.currentHeight || 0 : 0},
  scrollContent: {flexGrow: 1, paddingHorizontal: 20, paddingTop: 18, paddingBottom: 34},
  decorOne: {
    position: 'absolute',
    top: -80,
    right: -80,
    width: 260,
    height: 260,
    borderRadius: 130,
    backgroundColor: 'rgba(39, 103, 224, 0.18)',
  },
  decorTwo: {
    position: 'absolute',
    bottom: -100,
    left: -100,
    width: 280,
    height: 280,
    borderRadius: 140,
    backgroundColor: 'rgba(19, 150, 177, 0.11)',
  },
  backButton: {flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 4, marginBottom: 6},
  backText: {color: '#EAF2FF', fontSize: 14, fontWeight: '700'},
  heading: {alignItems: 'center', marginTop: 20, marginBottom: 25},
  headingIcon: {width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center'},
  title: {marginTop: 16, color: '#FFFFFF', fontSize: 26, lineHeight: 32, fontWeight: '900', textAlign: 'center'},
  subtitle: {marginTop: 9, maxWidth: 340, color: '#B8C6DA', fontSize: 14, lineHeight: 21, textAlign: 'center'},
  card: {
    padding: 22,
    borderRadius: 30,
    backgroundColor: '#FFFFFF',
    shadowColor: '#000000',
    shadowOpacity: 0.28,
    shadowRadius: 22,
    shadowOffset: {width: 0, height: 12},
    elevation: 12,
  },
});
