import React, {useEffect, useMemo, useState} from 'react';
import {ActivityIndicator, Pressable, StyleSheet, Text, View} from 'react-native';
import {Ionicons} from '@expo/vector-icons';
import {getActivityLog, type ActivityLogItem} from './mobileModules.service';
import {useI18n} from '../../i18n/I18nProvider';

/** The filter pills above the Activity Log. "Triggered Actions" is the table of results cleared from Recovery > Device Triggers. */
export const ACTIVITY_FILTERS = ['All', 'Security', 'Recovery', 'Billing', 'Family', 'Triggers'] as const;
export type ActivityFilter = (typeof ACTIVITY_FILTERS)[number];

const SECURITY_TYPES = new Set(['security', 'privacy', 'account', 'settings', 'warning', 'lock', 'auth']);
const RECOVERY_TYPES = new Set(['device', 'location', 'file', 'recovery', 'evidence']);
const BILLING_TYPES = new Set(['billing', 'plan', 'subscription']);

export type ActivityCategory = 'Security' | 'Recovery' | 'Billing' | 'Family' | 'Other';
/** The order of the sections under "All" is the order of the pills. "Other" only appears when something fits none of them. */
const CATEGORY_ORDER: ActivityCategory[] = ['Security', 'Recovery', 'Billing', 'Family', 'Other'];

/** Every entry sits under exactly one category (the first that fits): anything that is not plain info counts as Security. Device Triggers results are not categorised: they have their own table. */
function categoryOf(item: ActivityLogItem): ActivityCategory | null {
  const type = String(item.type || '').toLowerCase();
  if (type === 'trigger') return null;
  if (SECURITY_TYPES.has(type) || item.severity !== 'info') return 'Security';
  if (RECOVERY_TYPES.has(type)) return 'Recovery';
  if (BILLING_TYPES.has(type)) return 'Billing';
  if (type === 'family') return 'Family';
  return 'Other';
}

/** Which entries each pill shows. */
function matchesFilter(item: ActivityLogItem, filter: ActivityFilter): boolean {
  if (filter === 'All') return true;
  if (filter === 'Triggers') return String(item.type || '').toLowerCase() === 'trigger';
  return categoryOf(item) === filter;
}

type Props = {
  token: string;
  filter?: ActivityFilter;
};

export default function ActivityScreen({token, filter = 'All'}: Props): React.JSX.Element {
  const {t} = useI18n();
  const [items, setItems] = useState<ActivityLogItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');

  async function load() {
    setLoading(true);
    setMessage('');
    try {
      setItems(await getActivityLog(token));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t('m.activityScreen.unableToLoadActivityLog'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  // Cleared Device Triggers results have their own table; everything else is grouped by category. The pill above decides which parts are shown.
  const triggers = useMemo(() => items.filter(item => item.type === 'trigger'), [items]);
  const groups = useMemo(() => {
    const by: Record<ActivityCategory, ActivityLogItem[]> = {Security: [], Recovery: [], Billing: [], Family: [], Other: []};
    for (const item of items) {
      const category = categoryOf(item);
      if (category) by[category].push(item);
    }
    return by;
  }, [items]);
  const shownCategories = CATEGORY_ORDER.filter(category => (filter === 'All' ? category !== 'Other' || groups.Other.length > 0 : category === filter));
  const showTable = filter === 'All' || filter === 'Triggers';
  const counted = useMemo(() => items.filter(item => matchesFilter(item, filter)), [items, filter]);

  const warnings = useMemo(
    () => counted.filter(item => item.severity !== 'info').length,
    [counted],
  );

  return (
    <View style={styles.stack}>
      <View style={styles.rowBetween}>
        <Text style={styles.eyebrow}>{t('m.activityScreen.securityAudit')}</Text>
        <ActionLink label={t('web.advanced.refresh')} onPress={load} />
      </View>
      <Text style={styles.body}>
        {t('m.activityScreen.tamperAwareRecordOfSign')}
      </Text>

      <View style={styles.summary}>
        <Summary label={t('m.activityScreen.events')} value={counted.length} />
        <Summary label={t('m.activityScreen.warnings')} value={warnings} />
        <Summary label={t('m.activityScreen.synced')} value="Live" />
      </View>

      {loading ? <ActivityIndicator color="#2563ff" /> : null}
      {message ? <Text style={styles.message}>{message}</Text> : null}

      {shownCategories.map(category => (
        <ActivitySection key={category} title={category} items={groups[category]} loading={loading} failed={Boolean(message)} />
      ))}

      {showTable ? <TriggeredActions items={triggers} /> : null}
    </View>
  );
}

const ABOUT: Record<ActivityCategory, string> = {
  Security: 'Security activity covers sign-ins, password and two-step changes, privacy and account settings, and anything that needs your attention.',
  Recovery: 'Recovery activity covers registering devices, location reports, evidence, and lock or lost-mode actions.',
  Billing: 'Billing activity covers your plan, subscription and payments.',
  Family: 'Family activity covers the trusted contacts you invite and what they can do.',
  Other: 'Other account activity that does not belong to a category above.',
};

const meaningOf = (severity: string) => (severity === 'info' ? 'For your records. Nothing to do.' : severity === 'warning' ? 'Worth a look. Review it and change anything you do not recognise.' : 'Needs your attention now.');

function InfoLine({label, text}: {label: string; text: string}) {
  return (
    <Text style={styles.infoLine}>
      <Text style={styles.infoLabel}>{label}: </Text>
      {text}
    </Text>
  );
}

/** One category: its heading, how many entries it holds, and the entries. The INFO tag on an entry opens an explanation of that part. */
function ActivitySection({title, items, loading, failed}: {title: ActivityCategory; items: ActivityLogItem[]; loading: boolean; failed: boolean}) {
  const [openInfo, setOpenInfo] = useState<Record<string, boolean>>({});
  return (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <View style={styles.sectionBar} />
        <Text style={styles.sectionTitle}>{title}</Text>
        <Text style={styles.sectionCount}>{items.length}</Text>
      </View>
      {!items.length && !loading && !failed ? <Text style={styles.sectionEmpty}>No {title.toLowerCase()} activity yet.</Text> : null}
      {items.map((item, index) => {
        const isOpen = openInfo[item.id] === true;
        return (
          <View key={item.id} style={styles.timelineRow}>
            <View style={styles.timelineRail}>
              <View style={[styles.dot, item.severity !== 'info' && styles.warningDot]}>
                <Text style={styles.dotText}>{labelFor(item.type)}</Text>
              </View>
              {index < items.length - 1 ? <View style={styles.line} /> : null}
            </View>
            <View style={styles.eventCard}>
              <View style={styles.rowBetween}>
                <Text style={styles.eventTitle}>{item.title}</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={isOpen ? `Hide information about ${item.title}` : `Show information about ${item.title}`}
                  accessibilityState={{expanded: isOpen}}
                  hitSlop={8}
                  onPress={() => setOpenInfo(current => ({...current, [item.id]: !isOpen}))}>
                  <Text style={[styles.severity, item.severity !== 'info' && styles.warningSeverity]}>{item.severity.toUpperCase()} {isOpen ? '\u25b4' : '\u25be'}</Text>
                </Pressable>
              </View>
              <Text style={styles.eventDesc}>{item.description}</Text>
              <Text style={styles.time}>{new Date(item.createdAt).toLocaleString()}</Text>
              {isOpen ? (
                <View style={styles.infoBox}>
                  <InfoLine label={`About ${title}`} text={ABOUT[title]} />
                  <InfoLine label="What it means" text={meaningOf(String(item.severity))} />
                  <InfoLine label="Entry type" text={String(item.type)} />
                </View>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

const TRIGGER_TITLE = /^(.+?) (was performed|was not carried out|was queued|was started) \u00b7 (.+)$/;
const FROM_STATE: Record<string, string> = {'was performed': 'Performed', 'was not carried out': 'Failed', 'was queued': 'In-Queue', 'was started': 'Initiated'};

/** The table columns for one entry: stored with it, or (for an entry filed before they were stored) read from its title. */
function columnsOf(item: ActivityLogItem): {type: string; action: string; purpose: string} {
  const meta = item.meta;
  if (meta && meta.kind === 'trigger') return {type: meta.type ?? '', action: meta.action ?? '', purpose: meta.purpose ?? ''};
  const parsed = TRIGGER_TITLE.exec(item.title);
  return parsed ? {type: parsed[1] ?? item.title, action: FROM_STATE[parsed[2] ?? ''] ?? '', purpose: ''} : {type: item.title, action: '', purpose: ''};
}

const dateOf = (iso: string) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const two = (value: number) => String(value).padStart(2, '0');
  return `${two(date.getMonth() + 1)}/${two(date.getDate())}/${date.getFullYear()}`;
};

/** "Triggered Actions": the Device Triggers results that were cleared from Recovery, in the same table (Type, Action, File Transfer, Date) with a "+" for the explanation. */
function TriggeredActions({items}: {items: ActivityLogItem[]}) {
  const [open, setOpen] = useState(true);
  const [showAll, setShowAll] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const shown = showAll ? items : items.slice(0, 15);
  return (
    <View style={styles.trigCard}>
      <Pressable accessibilityRole="button" accessibilityState={{expanded: open}} onPress={() => setOpen(value => !value)} style={styles.trigHead}>
        <View style={styles.trigHeadText}>
          <Text style={styles.trigTitle}>Triggered Actions</Text>
          <Text style={styles.trigSub}>{items.length ? `${items.length} result${items.length === 1 ? '' : 's'} cleared from Device Triggers` : 'Nothing cleared from Device Triggers yet'}</Text>
        </View>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color="#fff" />
      </Pressable>
      {open && items.length ? (
        <View>
          <View style={styles.trigRow}>
            <Text style={[styles.trigTh, styles.cType]}>Type</Text>
            <Text style={[styles.trigTh, styles.cAction]}>Action</Text>
            <Text style={[styles.trigTh, styles.cPurpose]}>File Transfer</Text>
            <Text style={[styles.trigTh, styles.cDate]}>Date</Text>
            <View style={styles.cPlus} />
          </View>
          {shown.map(item => {
            const cols = columnsOf(item);
            const isOpen = expanded[item.id] === true;
            return (
              <View key={item.id} style={styles.trigItem}>
                <View style={styles.trigRow}>
                  <Text style={[styles.trigTd, styles.cType]} numberOfLines={1}>{cols.type}</Text>
                  <Text style={[styles.trigTd, styles.cAction, cols.action === 'Failed' && styles.trigBad]} numberOfLines={1}>{cols.action}</Text>
                  <Text style={[styles.trigTd, styles.cPurpose]} numberOfLines={1}>{cols.purpose}</Text>
                  <Text style={[styles.trigTd, styles.cDate]} numberOfLines={1}>{dateOf(item.createdAt)}</Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={isOpen ? `Hide what ${cols.type} did` : `Show what ${cols.type} did`}
                    accessibilityState={{expanded: isOpen}}
                    hitSlop={10}
                    onPress={() => setExpanded(current => ({...current, [item.id]: !isOpen}))}
                    style={styles.cPlus}>
                    <Text style={styles.trigPlus}>{isOpen ? '\u2212' : '+'}</Text>
                  </Pressable>
                </View>
                {isOpen ? (
                  <View>
                    <Text style={styles.trigExplain}>{item.description}</Text>
                    <Text style={styles.trigWhen}>{new Date(item.createdAt).toLocaleString()}</Text>
                  </View>
                ) : null}
              </View>
            );
          })}
          {items.length > shown.length ? (
            <Pressable accessibilityRole="button" onPress={() => setShowAll(true)}><Text style={styles.trigMore}>Show all {items.length}</Text></Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function Summary({label, value}: {label: string; value: string | number}) {
  return (
    <View style={styles.summaryItem}>
      <Text style={styles.summaryLabel}>{label}</Text>
      <Text style={styles.summaryValue}>{value}</Text>
    </View>
  );
}

function ActionLink({label, onPress}: {label: string; onPress: () => void}) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({pressed}) => pressed && styles.pressed}>
      <Text style={styles.actionLink}>{label}</Text>
    </Pressable>
  );
}

function labelFor(type: string) {
  if (type === 'device') return 'DV';
  if (type === 'location') return 'LC';
  if (type === 'lock') return 'LK';
  if (type === 'warning') return 'WA';
  if (type === 'file') return 'FL';
  if (type === 'trigger') return 'TR';
  return 'OK';
}

const styles = StyleSheet.create({
  section: {gap: 4},
  sectionHead: {flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 4, paddingBottom: 2},
  sectionBar: {width: 3, height: 16, borderRadius: 2, backgroundColor: '#2563ff'},
  sectionTitle: {color: '#0f3fb6', fontSize: 15, fontWeight: '900'},
  sectionCount: {color: '#42577a', backgroundColor: '#dbeafe', fontSize: 11, fontWeight: '800', borderRadius: 999, overflow: 'hidden', paddingHorizontal: 7, paddingVertical: 1},
  sectionEmpty: {color: '#64748b', fontSize: 12, paddingBottom: 6},
  infoBox: {marginTop: 8, padding: 8, borderRadius: 10, backgroundColor: '#eff6ff', gap: 4},
  infoLine: {color: '#42577a', fontSize: 11, lineHeight: 16},
  infoLabel: {color: '#0f3fb6', fontWeight: '800'},
  trigCard: {backgroundColor: '#1F4573', borderRadius: 14, padding: 10, gap: 4},
  trigHead: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 2},
  trigHeadText: {flex: 1},
  trigTitle: {color: '#fff', fontSize: 15, fontWeight: '800'},
  trigSub: {color: '#bfdbfe', fontSize: 11, marginTop: 1},
  trigRow: {flexDirection: 'row', alignItems: 'center', paddingVertical: 5, gap: 4},
  trigItem: {borderBottomColor: 'rgba(255,255,255,0.18)', borderBottomWidth: StyleSheet.hairlineWidth},
  trigTh: {color: '#fff', fontSize: 10, fontWeight: '700', textDecorationLine: 'underline'},
  trigTd: {color: '#fff', fontSize: 11, fontWeight: '600'},
  trigBad: {color: '#fecaca'},
  trigPlus: {color: '#fff', fontSize: 18, fontWeight: '800', textAlign: 'center'},
  trigExplain: {color: '#dbeafe', fontSize: 11, lineHeight: 16, paddingBottom: 2, paddingRight: 6},
  trigWhen: {color: '#9ec5ff', fontSize: 10, paddingBottom: 8},
  trigMore: {color: '#fff', fontSize: 12, fontWeight: '800', textDecorationLine: 'underline', paddingTop: 8, textAlign: 'center'},
  cType: {width: '20%'},
  cAction: {width: '19%'},
  cPurpose: {width: '29%'},
  cDate: {width: '21%'},
  cPlus: {width: '9%', alignItems: 'center', justifyContent: 'center'},
  stack: {
    gap: 8,
  },
  rowBetween: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'space-between',
  },
  eyebrow: {
    color: '#0f56ff',
    fontSize: 11,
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
    fontSize: 12,
    lineHeight: 16,
  },
  actionLink: {
    color: '#0f56ff',
    fontWeight: '900',
  },
  pressed: {
    opacity: 0.75,
  },
  summary: {
    borderColor: '#d2def1',
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    padding: 8,
  },
  summaryItem: {
    flex: 1,
  },
  summaryLabel: {
    color: '#64748b',
    fontSize: 10,
    fontWeight: '900',
    textTransform: 'uppercase',
  },
  summaryValue: {
    color: '#061b46',
    fontSize: 18,
    fontWeight: '900',
    marginTop: 2,
  },
  message: {
    backgroundColor: '#eff6ff',
    borderRadius: 10,
    color: '#0f3fb6',
    fontWeight: '800',
    padding: 8,
  },
  timelineRow: {
    alignItems: 'stretch',
    flexDirection: 'row',
  },
  timelineRail: {
    alignItems: 'center',
    width: 30,
  },
  dot: {
    alignItems: 'center',
    backgroundColor: '#2563ff',
    borderRadius: 12,
    height: 24,
    justifyContent: 'center',
    width: 24,
  },
  warningDot: {
    backgroundColor: '#f59e0b',
  },
  dotText: {
    color: '#ffffff',
    fontSize: 9,
    fontWeight: '900',
  },
  line: {
    backgroundColor: '#d2def1',
    flex: 1,
    width: 2,
  },
  eventCard: {
    borderColor: '#d2def1',
    borderRadius: 12,
    borderWidth: 1,
    flex: 1,
    marginBottom: 8,
    padding: 10,
  },
  eventTitle: {
    color: '#061b46',
    flex: 1,
    fontSize: 14,
    fontWeight: '900',
  },
  severity: {
    backgroundColor: '#dbeafe',
    borderRadius: 999,
    color: '#0f56ff',
    fontSize: 9,
    fontWeight: '900',
    overflow: 'hidden',
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  warningSeverity: {
    backgroundColor: '#fef3c7',
    color: '#92400e',
  },
  eventDesc: {
    color: '#42577a',
    lineHeight: 16,
    marginTop: 4,
    fontSize: 12,
  },
  time: {
    color: '#64748b',
    fontSize: 11,
    marginTop: 6,
  },
});
