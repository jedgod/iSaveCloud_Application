import React, {useEffect, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  createSupportTicket,
  getSupportHome,
  type SupportHome,
} from './mobileModules.service';
import {useI18n} from '../../i18n/I18nProvider';

type Props = {
  token: string;
  onActivity?: (message: string) => void;
};

export default function SupportScreen({token, onActivity}: Props): React.JSX.Element {
  const {t} = useI18n();
  const [support, setSupport] = useState<SupportHome | null>(null);
  const [subject, setSubject] = useState(t('m.supportScreen.recoveryAssistanceRequest'));
  const [message, setMessage] = useState(t('m.supportScreen.iNeedHelpWithMy'));
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    getSupportHome(token)
      .then(setSupport)
      .catch(() =>
        setSupport({
          email: 'support@isavecloud.com',
          phone: '+1 (240) 901 5567',
          priority: 'Standard',
          responseTime: 'Under 4 hours',
        }),
      );
  }, [token]);

  async function submitTicket() {
    setLoading(true);
    setStatus('');
    try {
      await createSupportTicket(token, {
        message,
        priority: 'standard',
        subject,
      });
      setStatus(t('m.supportScreen.supportTicketCreated'));
      onActivity?.('Support ticket created');
    } catch (error) {
      const nextMessage = error instanceof Error ? error.message : t('m.supportScreen.unableToCreateSupportTicket');
      setStatus(nextMessage);
      Alert.alert(t('m.supportScreen.supportTicketFailed'), nextMessage);
    } finally {
      setLoading(false);
    }
  }

  return (
    <View style={styles.stack}>
      <Text style={styles.eyebrow}>{t('web.login.helpCenter')}</Text>
      <Text style={styles.heading}>{t('nav.support')}</Text>
      <Text style={styles.body}>
        {t('m.supportScreen.getHelpWithAccountRecovery')}
      </Text>

      <View style={styles.hero}>
        <View style={styles.heroMark}>
          <Text style={styles.heroMarkText}>{t('m.supportScreen.sc')}</Text>
        </View>
        <View style={styles.heroText}>
          <Text style={styles.heroTitle}>{t('m.supportScreen.isavecloudSupport')}</Text>
          <Text style={styles.heroBody}>
            {t('m.supportScreen.typicalResponse')} {support?.responseTime || t('m.supportScreen.under4Hours')}
          </Text>
        </View>
      </View>

      <View style={styles.quickGrid}>
        <QuickCard
          label={t('m.supportScreen.call')}
          value={support?.phone || '+1 (240) 901 5567'}
          onPress={() => Linking.openURL('tel:+12409015567')}
        />
        <QuickCard
          label={t('web.registerDevice.email')}
          value={support?.email || 'support@isavecloud.com'}
          onPress={() => Linking.openURL('mailto:support@isavecloud.com')}
        />
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>{t('m.supportScreen.createSupportTicket')}</Text>
        <TextInput
          value={subject}
          onChangeText={setSubject}
          placeholder={t('web.support.subject')}
          style={styles.input}
        />
        <TextInput
          multiline
          value={message}
          onChangeText={setMessage}
          placeholder={t('m.supportScreen.describeTheIssue')}
          style={[styles.input, styles.messageInput]}
        />
        <ActionButton label={t('m.supportScreen.submitTicket')} loading={loading} onPress={submitTicket} />
        {status ? <Text style={styles.status}>{status}</Text> : null}
      </View>

      <Text style={styles.sectionTitle}>{t('m.supportScreen.popularHelpTopics')}</Text>
      <HelpTopic
        title={t('m.supportScreen.howToRegisterAPhone')}
        description={t('m.supportScreen.manualUsbHelperAndMobile')}
      />
      <HelpTopic
        title={t('m.supportScreen.howBillingUpgradesUnlockFeatures')}
        description={t('m.supportScreen.paymentStatusUpdatesYourPlan')}
      />
      <HelpTopic
        title={t('m.supportScreen.howPoliceReportsAreGenerated')}
        description={t('m.supportScreen.digitalEvidenceTimelineChainOf')}
      />
    </View>
  );
}

function QuickCard({
  label,
  onPress,
  value,
}: {
  label: string;
  onPress: () => void;
  value: string;
}) {
  const {t} = useI18n();
  return (
    <View style={styles.quickCard}>
      <Text style={styles.quickLabel}>{label}</Text>
      <Text style={styles.quickValue}>{value}</Text>
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        style={({pressed}) => [styles.outlineButton, pressed && styles.pressed]}>
        <Text style={styles.outlineButtonText}>{t('web.enterpriseFileViewer.open')}</Text>
      </Pressable>
    </View>
  );
}

function HelpTopic({description, title}: {description: string; title: string}) {
  const {t} = useI18n();
  return (
    <View style={styles.topic}>
      <View style={styles.topicBody}>
        <Text style={styles.topicTitle}>{title}</Text>
        <Text style={styles.muted}>{description}</Text>
      </View>
      <Text style={styles.topicStatus}>{t('web.advanced.ready')}</Text>
    </View>
  );
}

function ActionButton({
  label,
  loading,
  onPress,
}: {
  label: string;
  loading?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={loading}
      onPress={onPress}
      style={({pressed}) => [styles.button, pressed && styles.pressed, loading && styles.disabled]}>
      {loading ? <ActivityIndicator color="#ffffff" /> : <Text style={styles.buttonText}>{label}</Text>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  stack: {
    gap: 12,
  },
  eyebrow: {
    color: '#0f56ff',
    fontSize: 12,
    fontWeight: '900',
    textTransform: 'uppercase',
  },
  heading: {
    color: '#061b46',
    fontSize: 24,
    fontWeight: '900',
  },
  body: {
    color: '#42577a',
    fontSize: 15,
    lineHeight: 22,
  },
  hero: {
    alignItems: 'center',
    backgroundColor: '#082f70',
    borderRadius: 16,
    flexDirection: 'row',
    gap: 12,
    padding: 16,
  },
  heroMark: {
    alignItems: 'center',
    backgroundColor: '#2563ff',
    borderRadius: 24,
    height: 48,
    justifyContent: 'center',
    width: 48,
  },
  heroMarkText: {
    color: '#ffffff',
    fontWeight: '900',
  },
  heroText: {
    flex: 1,
  },
  heroTitle: {
    color: '#ffffff',
    fontSize: 18,
    fontWeight: '900',
  },
  heroBody: {
    color: '#bfdbfe',
    marginTop: 4,
  },
  quickGrid: {
    flexDirection: 'row',
    gap: 10,
  },
  quickCard: {
    borderColor: '#d2def1',
    borderRadius: 16,
    borderWidth: 1,
    flex: 1,
    gap: 8,
    padding: 14,
  },
  quickLabel: {
    color: '#061b46',
    fontWeight: '900',
  },
  quickValue: {
    color: '#64748b',
    flex: 1,
    fontSize: 12,
  },
  card: {
    borderColor: '#d2def1',
    borderRadius: 16,
    borderWidth: 1,
    gap: 10,
    padding: 14,
  },
  cardTitle: {
    color: '#061b46',
    fontSize: 18,
    fontWeight: '900',
  },
  input: {
    backgroundColor: '#ffffff',
    borderColor: '#c9d8f0',
    borderRadius: 12,
    borderWidth: 1,
    color: '#061b46',
    minHeight: 48,
    paddingHorizontal: 12,
  },
  messageInput: {
    minHeight: 100,
    paddingTop: 12,
    textAlignVertical: 'top',
  },
  button: {
    alignItems: 'center',
    backgroundColor: '#2563ff',
    borderRadius: 12,
    justifyContent: 'center',
    minHeight: 48,
    paddingHorizontal: 12,
  },
  buttonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '900',
  },
  outlineButton: {
    alignItems: 'center',
    backgroundColor: '#ffffff',
    borderColor: '#c9d8f0',
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 42,
    paddingHorizontal: 12,
  },
  outlineButtonText: {
    color: '#0f56ff',
    fontWeight: '900',
  },
  disabled: {
    opacity: 0.65,
  },
  pressed: {
    opacity: 0.75,
  },
  status: {
    backgroundColor: '#eff6ff',
    borderRadius: 12,
    color: '#0f3fb6',
    fontWeight: '800',
    padding: 12,
  },
  sectionTitle: {
    color: '#061b46',
    fontSize: 18,
    fontWeight: '900',
    marginTop: 4,
  },
  topic: {
    alignItems: 'center',
    borderColor: '#d2def1',
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 12,
    padding: 14,
  },
  topicBody: {
    flex: 1,
  },
  topicTitle: {
    color: '#061b46',
    fontSize: 15,
    fontWeight: '900',
  },
  muted: {
    color: '#64748b',
    lineHeight: 19,
    marginTop: 3,
  },
  topicStatus: {
    backgroundColor: '#dcfce7',
    borderRadius: 999,
    color: '#15803d',
    fontSize: 11,
    fontWeight: '900',
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
});
