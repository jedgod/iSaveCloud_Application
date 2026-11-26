import React, {useEffect, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  getFamilyMembers,
  inviteFamilyMember,
  type FamilyMember,
} from './mobileModules.service';
import {useI18n} from '../../i18n/I18nProvider';

type Props = {
  token: string;
  onActivity?: (message: string) => void;
};

export default function FamilyScreen({token, onActivity}: Props): React.JSX.Element {
  const {t} = useI18n();
  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  async function load() {
    setLoading(true);
    setMessage('');
    try {
      setMembers(await getFamilyMembers(token));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t('m.familyScreen.unableToLoadFamilyContacts'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  async function handleInvite() {
    const cleanName = name.trim();
    const cleanEmail = email.trim();
    // Nothing is sent until there is a real name and a plausible e-mail address.
    if (!cleanName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setMessage("Enter the contact's name and a valid e-mail address.");
      return;
    }
    setSaving(true);
    setMessage('');
    try {
      const member = await inviteFamilyMember(token, {
        email: cleanEmail,
        name: cleanName,
        role: 'trusted_contact',
      });
      setName('');
      setEmail('');
      setMembers(current => [member, ...current]);
      setMessage(t('m.familyScreen.secureInviteSentToTrusted'));
      onActivity?.(`Family invite sent to ${member.email}`);
    } catch (error) {
      const nextMessage = error instanceof Error ? error.message : t('m.familyScreen.unableToInviteContact');
      setMessage(nextMessage);
      Alert.alert(t('m.familyScreen.inviteFailed'), nextMessage);
    } finally {
      setSaving(false);
    }
  }

  return (
    <View style={styles.stack}>
      <Text style={styles.eyebrow}>{t('web.caseOverview.trustedContacts')}</Text>
      <Text style={styles.heading}>{t('m.familyScreen.familyRecovery')}</Text>
      <Text style={styles.body}>
        {t('m.familyScreen.inviteTrustedContactsWhoCan')}
      </Text>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>{t('m.familyScreen.inviteFamilyContact')}</Text>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder={t('web.createAccount.fullName')}
          style={styles.input}
        />
        <TextInput
          autoCapitalize="none"
          keyboardType="email-address"
          value={email}
          onChangeText={setEmail}
          placeholder={t('web.createAccount.emailAddress')}
          style={styles.input}
        />
        <ActionButton label={t('m.familyScreen.sendSecureInvite')} loading={saving} onPress={handleInvite} />
      </View>

      <View style={styles.rowBetween}>
        <Text style={styles.sectionTitle}>{t('m.familyScreen.activeContacts')}</Text>
        <ActionLink label={t('web.advanced.refresh')} onPress={load} />
      </View>

      {loading ? <ActivityIndicator color="#2563ff" /> : null}
      {message ? <Text style={styles.message}>{message}</Text> : null}

      {!loading && !members.length && !message ? <Text style={styles.body}>No trusted contacts yet. Invite someone above.</Text> : null}

      {members.map(member => (
        <View key={member.id} style={styles.memberCard}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{member.name.slice(0, 1).toUpperCase()}</Text>
          </View>
          <View style={styles.memberBody}>
            <View style={styles.rowBetween}>
              <Text style={styles.memberName}>{member.name}</Text>
              <Text
                style={[
                  styles.badge,
                  member.status === 'active' ? styles.badgeActive : styles.badgePending,
                ]}>
                {member.status.toUpperCase()}
              </Text>
            </View>
            <Text style={styles.muted}>{member.email}</Text>
            <Text style={styles.permission}>
              {member.canRecover ? t('m.familyScreen.recoveryAlertsAndOwnershipWitness') : t('m.familyScreen.recoveryAlerts')}
            </Text>
          </View>
        </View>
      ))}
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

function ActionLink({label, onPress}: {label: string; onPress: () => void}) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({pressed}) => pressed && styles.pressed}>
      <Text style={styles.actionLink}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  stack: {
    gap: 8,
  },
  eyebrow: {
    color: '#0f56ff',
    fontSize: 11,
    fontWeight: '900',
    textTransform: 'uppercase',
  },
  heading: {
    color: '#061b46',
    fontSize: 18,
    fontWeight: '900',
  },
  body: {
    color: '#42577a',
    fontSize: 13,
    lineHeight: 18,
  },
  card: {
    borderColor: '#d2def1',
    borderRadius: 12,
    borderWidth: 1,
    gap: 8,
    padding: 10,
  },
  cardTitle: {
    color: '#061b46',
    fontSize: 15,
    fontWeight: '900',
  },
  input: {
    backgroundColor: '#ffffff',
    borderColor: '#c9d8f0',
    borderRadius: 10,
    borderWidth: 1,
    color: '#061b46',
    minHeight: 40,
    paddingHorizontal: 10,
  },
  button: {
    alignItems: 'center',
    backgroundColor: '#2563ff',
    borderRadius: 10,
    justifyContent: 'center',
    minHeight: 40,
    paddingHorizontal: 10,
  },
  buttonText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '900',
  },
  disabled: {
    opacity: 0.65,
  },
  pressed: {
    opacity: 0.75,
  },
  rowBetween: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'space-between',
  },
  sectionTitle: {
    color: '#061b46',
    fontSize: 15,
    fontWeight: '900',
  },
  actionLink: {
    color: '#0f56ff',
    fontWeight: '900',
  },
  message: {
    backgroundColor: '#eff6ff',
    borderRadius: 10,
    color: '#0f3fb6',
    fontWeight: '800',
    padding: 8,
  },
  memberCard: {
    alignItems: 'flex-start',
    borderColor: '#d2def1',
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 10,
    padding: 10,
  },
  avatar: {
    alignItems: 'center',
    backgroundColor: '#2563ff',
    borderRadius: 16,
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  avatarText: {
    color: '#ffffff',
    fontWeight: '900',
  },
  memberBody: {
    flex: 1,
    gap: 3,
  },
  memberName: {
    color: '#061b46',
    flex: 1,
    fontSize: 14,
    fontWeight: '900',
  },
  muted: {
    color: '#64748b',
  },
  permission: {
    color: '#0f56ff',
    fontSize: 11,
    fontWeight: '800',
    marginTop: 2,
  },
  badge: {
    borderRadius: 999,
    fontSize: 10,
    fontWeight: '900',
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  badgeActive: {
    backgroundColor: '#dcfce7',
    color: '#15803d',
  },
  badgePending: {
    backgroundColor: '#fef3c7',
    color: '#92400e',
  },
});
