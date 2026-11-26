import {DeviceImage} from '../../components/DeviceImage';
import React, {useEffect, useMemo, useState} from 'react';
import {
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Location from 'expo-location';
import {apiRequest} from '../../services/api';
import type {AuthSession} from '../auth/types';
import {getDashboardSummary, type DashboardSummary} from './dashboard.service';
import {RecoveryScoreCard} from './components/RecoveryScoreCard';
import {SecurityAlertsCard} from './components/SecurityAlertsCard';
import DeviceListScreen from '../devices/DeviceListScreen';
import RegisterDeviceScreen from '../devices/RegisterDeviceScreen';
import ActivityScreen, {ACTIVITY_FILTERS, type ActivityFilter} from '../mobileModules/ActivityScreen';
import FamilyScreen from '../mobileModules/FamilyScreen';
import SecuritySettingsScreen from '../mobileModules/SecuritySettingsScreen';
import MfaSettingsScreen from '../auth/screens/MfaSettingsScreen';
import PushApprovalScreen from '../auth/screens/PushApprovalScreen';
import SupportScreen from '../mobileModules/SupportScreen';
import PlansScreen from '../subscriptions/PlansScreen';
import {DashboardScreen as IndustrialDashboardScreen} from '../../screens/DashboardScreen';
import {MyDevicesScreen as IndustrialDevicesScreen} from '../../screens/MyDevicesScreen';
import {RecoveryCenterScreen as IndustrialRecoveryScreen} from '../../screens/RecoveryCenterScreen';
import {StorageBackupScreen} from '../../screens/StorageBackupScreen';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useI18n} from '../../i18n/I18nProvider';

type Props = {
  session: AuthSession;
  onSignOut: () => void;
  pendingPushApprovalChallengeId?: string | null;
  onConsumePendingPushApproval?: () => void;
};

type ActiveScreen =
  | 'dashboard'
  | 'devices'
  | 'recovery'
  | 'family'
  | 'more'
  | 'register'
  | 'billing'
  | 'storage'
  | 'activity'
  | 'settings'
  | 'mfa-setup'
  | 'push-approval'
  | 'support'
  | 'profile'
  | 'about'
  | 'language';

type BottomTab = 'dashboard' | 'devices' | 'recovery' | 'family' | 'more';

type Plan = 'trial' | 'basic' | 'pro' | 'enterprise';

type RecoveryCase = {
  id: string;
  caseNumber: string;
  status: 'investigating' | 'lost_mode' | 'recovered';
  deviceId: string;
  deviceName: string;
  lostModeTriggeredFrom: 'desktop_web' | 'mobile_app' | null;
  lostModeTargetDeviceId: string | null;
  policeReportReady: boolean;
};

type DeviceLocation = {
  accuracy?: number;
  latitude: number;
  longitude: number;
  updatedAt: string;
};

type MobileRecoveryResponse = {
  case: RecoveryCase | null;
  lastLocation: DeviceLocation | null;
  route: DeviceLocation[];
};

const BOTTOM_TABS: Array<{id: BottomTab; label: string}> = [
  {id: 'dashboard', label: 'Dashboard'},
  {id: 'devices', label: 'Devices'},
  {id: 'recovery', label: 'Recovery'},
  {id: 'family', label: 'Family'},
  {id: 'more', label: 'More'},
];

let cachedNativeMaps: null | {
  default: React.ComponentType<any>;
  Marker: React.ComponentType<any>;
  Polyline: React.ComponentType<any>;
  PROVIDER_GOOGLE?: any;
} = null;

function getNativeMaps() {
  if (Platform.OS === 'web') {
    return null;
  }

  if (cachedNativeMaps) {
    return cachedNativeMaps;
  }

  try {
    const maps = require('react-native-maps');
    cachedNativeMaps = {
      default: maps.default,
      Marker: maps.Marker,
      Polyline: maps.Polyline,
      PROVIDER_GOOGLE: maps.PROVIDER_GOOGLE,
    };
    return cachedNativeMaps;
  } catch {
    return null;
  }
}

export default function DashboardScreen({
  session,
  onSignOut,
  pendingPushApprovalChallengeId,
  onConsumePendingPushApproval,
}: Props): React.JSX.Element {
  const {tx, t} = useI18n();
  const insets = useSafeAreaInsets();
  const [activeScreen, setActiveScreen] = useState<ActiveScreen>('dashboard');

  useEffect(() => {
    if (pendingPushApprovalChallengeId) {
      setActiveScreen('push-approval');
    }
  }, [pendingPushApprovalChallengeId]);
  const [entitlements, setEntitlements] = useState<any>(null);
  const [dashboardSummary, setDashboardSummary] = useState<DashboardSummary | null>(null);
  const [activity, setActivity] = useState([
    t('m.dashboardScreen.signedInToIsavecloudMobile'),
    t('m.dashboardScreen.dashboardSessionVerified'),
  ]);
  const [planOverride, setPlanOverride] = useState<string | null>(null);

  useEffect(() => {
    apiRequest('/me/entitlements', {token: session.accessToken})
      .then(setEntitlements)
      .catch(() => setEntitlements(null));
  }, [session.accessToken]);

  useEffect(() => {
    let cancelled = false;

    function load() {
      getDashboardSummary(session.accessToken)
        .then(summary => {
          if (!cancelled) setDashboardSummary(summary);
        })
        .catch(() => undefined);
    }

    load();
    const interval = setInterval(load, 30000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [session.accessToken]);

  const user = session.user;
  const limits = entitlements?.limits || user.limits || {};
  const planName = planOverride || user.planName || entitlements?.plan?.tier || user.tier || 'Free';
  const trialDaysRemaining = Number(entitlements?.trial?.daysRemaining ?? 24);
  const activeBottomTab = getBottomTab(activeScreen);

  function navigate(screen: ActiveScreen) {
    setActiveScreen(screen);
  }

  function addActivity(item: string) {
    setActivity(current => [item, ...current].slice(0, 8));
  }

  function upgradePlan(plan: string) {
    setPlanOverride(plan);
    addActivity(`Plan changed to ${plan}`);
  }

  if (activeScreen === 'push-approval' && pendingPushApprovalChallengeId) {
    return (
      <PushApprovalScreen
        token={session.accessToken}
        challengeId={pendingPushApprovalChallengeId}
        onComplete={() => {
          onConsumePendingPushApproval?.();
          navigate('dashboard');
        }}
      />
    );
  }

  const handleIndustrialNavigate = (screen: string) => {
    const routes: Record<string, ActiveScreen> = {
      DASHBOARD: 'dashboard',
      DEVICES: 'devices',
      RECOVERY: 'recovery',
      LOCATE: 'recovery',
      LOST_MODE: 'recovery',
      BACKUP: 'storage',
      REGISTER_DEVICE: 'register',
      REPORT: 'support',
      SUPPORT: 'support',
      SECURITY: 'settings',
      ACTIVITY: 'activity',
      FAMILY: 'family',
      MORE: 'more',
      OWNERSHIP: 'recovery',
      MAP: 'recovery',
      PROTECTION: 'settings',
      ENROLLMENT: 'recovery',
      NOTIFY: 'recovery',
      CASE: 'recovery',
      RECOVERY_CASE: 'recovery',
      ALL_CASES: 'recovery',
    };
    navigate(routes[screen] || 'dashboard');
  };

  if (activeScreen === 'dashboard') {
    return (
      <IndustrialDashboardScreen
        accessToken={session.accessToken}
        initialUserName={session.user.name || session.user.fullName}
        initialPlanName={planName}
        onNavigate={handleIndustrialNavigate}
      />
    );
  }

  if (activeScreen === 'devices') {
    return <IndustrialDevicesScreen accessToken={session.accessToken} onNavigate={handleIndustrialNavigate} />;
  }

  if (activeScreen === 'recovery') {
    return <IndustrialRecoveryScreen accessToken={session.accessToken} onNavigate={handleIndustrialNavigate} />;
  }

  if (activeScreen === 'storage') {
    return (
      <StorageBackupScreen
        token={session.accessToken}
        onActivity={addActivity}
        onBack={() => navigate('more')}
        onNavigate={navigate}
      />
    );
  }

  return (
    <View style={styles.shell}>
      <StatusBar barStyle="dark-content" />
      <ScrollView contentContainerStyle={[styles.content, {paddingTop: insets.top + 8}]} showsVerticalScrollIndicator={false}>
        <AppContent
          activeScreen={activeScreen}
          activity={activity}
          addActivity={addActivity}
          dashboardSummary={dashboardSummary}
          limits={limits}
          navigate={navigate}
          onSignOut={onSignOut}
          planName={planName}
          session={session}
          trialDaysRemaining={trialDaysRemaining}
          upgradePlan={upgradePlan}
          user={user}
        />
      </ScrollView>

      <View style={[styles.bottomNav, {paddingBottom: Math.max(insets.bottom, 8)}]}>
        {BOTTOM_TABS.map(tab => {
          const isActive = activeBottomTab === tab.id;
          return (
            <Pressable
              accessibilityRole="button"
              key={tab.id}
              onPress={() => navigate(tab.id)}
              style={({pressed}) => [
                styles.navItem,
                isActive && styles.navItemActive,
                pressed && styles.pressed,
              ]}>
              <NavGlyph active={isActive} tab={tab.id} />
              <Text style={[styles.navLabel, isActive && styles.navLabelActive]}>{tx(tab.label)}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function getBottomTab(screen: ActiveScreen): BottomTab {
  if (screen === 'devices' || screen === 'register') return 'devices';
  if (screen === 'recovery') return 'recovery';
  if (screen === 'family') return 'family';
  if (
    screen === 'more' ||
    screen === 'billing' ||
    screen === 'storage' ||
    screen === 'activity' ||
    screen === 'settings' ||
    screen === 'mfa-setup' ||
    screen === 'push-approval' ||
    screen === 'support' ||
    screen === 'profile' ||
    screen === 'about' ||
    screen === 'language'
  ) {
    return 'more';
  }
  return 'dashboard';
}

function NavGlyph({active, tab}: {active: boolean; tab: BottomTab}) {
  const colorStyle = active ? styles.glyphActive : styles.glyphIdle;

  if (tab === 'dashboard') {
    return (
      <View style={styles.glyphBox}>
        <View style={[styles.homeRoof, colorStyle]} />
        <View style={[styles.homeBody, colorStyle]} />
      </View>
    );
  }

  if (tab === 'devices') {
    return (
      <View style={styles.glyphBox}>
        <View style={[styles.phoneGlyph, colorStyle]}>
          <View style={[styles.phoneGlyphDot, colorStyle]} />
        </View>
      </View>
    );
  }

  if (tab === 'recovery') {
    return (
      <View style={styles.glyphBox}>
        <View style={[styles.pinGlyph, colorStyle]}>
          <View style={[styles.pinDot, colorStyle]} />
        </View>
        <View style={[styles.pinStem, colorStyle]} />
      </View>
    );
  }

  if (tab === 'family') {
    return (
      <View style={styles.glyphBox}>
        <View style={[styles.familyHead, styles.familyHeadLeft, colorStyle]} />
        <View style={[styles.familyHead, styles.familyHeadCenter, colorStyle]} />
        <View style={[styles.familyHead, styles.familyHeadRight, colorStyle]} />
        <View style={[styles.familyBase, colorStyle]} />
      </View>
    );
  }

  return (
    <View style={styles.glyphBox}>
      <View style={[styles.moreBar, colorStyle]} />
      <View style={[styles.moreBar, colorStyle]} />
      <View style={[styles.moreBar, colorStyle]} />
    </View>
  );
}

function AppContent({
  activeScreen,
  activity,
  addActivity,
  dashboardSummary,
  limits,
  navigate,
  onSignOut,
  planName,
  session,
  trialDaysRemaining,
  upgradePlan,
  user,
}: {
  activeScreen: ActiveScreen;
  activity: string[];
  addActivity: (item: string) => void;
  dashboardSummary: DashboardSummary | null;
  limits: any;
  navigate: (screen: ActiveScreen) => void;
  onSignOut: () => void;
  planName: string;
  session: AuthSession;
  trialDaysRemaining: number;
  upgradePlan: (plan: string) => void;
  user: AuthSession['user'];
}) {
  const {t} = useI18n();
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>('All');
  switch (activeScreen) {
    case 'register':
      return (
        <ScreenFrame
          title={t('nav.registerDevice')}
          subtitle="Register this phone. Register other devices from their own iSaveCloud app."
          onBack={() => navigate('devices')}>
          <RegisterDeviceScreen
            token={session.accessToken}
            onRegistered={() => {
              addActivity('Device registered from mobile');
              navigate('devices');
            }}
          />
        </ScreenFrame>
      );
    case 'devices':
      return (
        <ScreenFrame title={t('nav.devices')} subtitle={t('m.dashboardScreen.locateLockRecoverAndProtect')}>
          <DeviceListScreen
            planName={planName}
            token={session.accessToken}
            onRegister={() => navigate('register')}
            onDeviceAction={action => addActivity(action)}
          />
        </ScreenFrame>
      );
    case 'recovery':
      return (
        <RecoveryScreen
          addActivity={addActivity}
          plan={String(planName).toLowerCase() as Plan}
          token={session.accessToken}
          userId={session.userId}
        />
      );
    case 'family':
      return (
        <ScreenFrame title={t('m.dashboardScreen.familyProtection')} subtitle={t('m.dashboardScreen.trustedPeopleProtectedAccessAnd')}>
          <FamilyScreen token={session.accessToken} onActivity={addActivity} />
        </ScreenFrame>
      );
    case 'billing':
      return (
        <ScreenFrame title={t('web.billingPageClient.billing')} subtitle={t('m.dashboardScreen.livePlansSubscriptionStatusAnd')} onBack={() => navigate('more')}>
          <PlansScreen token={session.accessToken} onActivity={addActivity} />
        </ScreenFrame>
      );
    case 'activity':
      return (
        <ScreenFrame title={t('web.files.activityLog')} subtitle={t('m.dashboardScreen.securityRecoveryBillingFamilyAnd')} onBack={() => navigate('more')}>
          <FilterPills labels={ACTIVITY_FILTERS} active={activityFilter} onSelect={label => setActivityFilter(label as ActivityFilter)} />
          <ActivityScreen token={session.accessToken} filter={activityFilter} />
          {activityFilter === 'All' ? (
            <Panel title={t('m.dashboardScreen.localSession')}>
              {activity.map((item, index) => (
                <TimelineItem key={`${item}-${index}`} title={item} time={index === 0 ? 'Now' : 'Earlier'} />
              ))}
            </Panel>
          ) : null}
        </ScreenFrame>
      );
    case 'settings':
      return (
        <ScreenFrame title={t('nav.settings')} subtitle={t('m.dashboardScreen.securityNotificationsBackupPrivacyAnd')} onBack={() => navigate('more')}>
          <SecuritySettingsScreen
            email={user.email}
            name={user.name}
            onActivity={addActivity}
            onManageMfa={() => navigate('mfa-setup')}
            planName={planName}
            token={session.accessToken}
          />
        </ScreenFrame>
      );
    case 'mfa-setup':
      return (
        <MfaSettingsScreen
          token={session.accessToken}
          onBack={() => navigate('settings')}
          onChanged={() => {
            addActivity('Two-step verification settings updated');
            navigate('settings');
          }}
        />
      );
    case 'support':
      return (
        <ScreenFrame title={t('nav.support')} subtitle={t('m.dashboardScreen.professionalHelpCenterForRecovery')} onBack={() => navigate('more')}>
          <SupportScreen token={session.accessToken} onActivity={addActivity} />
        </ScreenFrame>
      );
    case 'profile':
      return <ProfileScreen onBack={() => navigate('more')} user={user} planName={planName} />;
    case 'about':
      return <AboutScreen onBack={() => navigate('more')} />;
    case 'language':
      return <LanguageScreen onBack={() => navigate('more')} />;
    case 'more':
      return (
        <MoreScreen
          onNavigate={navigate}
          onSignOut={onSignOut}
          planName={planName}
          user={user}
        />
      );
    default:
      return (
        <DashboardHome
          dashboardSummary={dashboardSummary}
          limits={limits}
          navigate={navigate}
          planName={planName}
          trialDaysRemaining={trialDaysRemaining}
          user={user}
        />
      );
  }
}

function DashboardHome({
  dashboardSummary,
  limits,
  navigate,
  planName,
  trialDaysRemaining,
  user,
}: {
  dashboardSummary: DashboardSummary | null;
  limits: any;
  navigate: (screen: ActiveScreen) => void;
  planName: string;
  trialDaysRemaining: number;
  user: AuthSession['user'];
}) {
  const {t, tx} = useI18n();
  return (
    <>
      <View style={styles.hero}>
        <View>
          <Text style={styles.heroLogo}>{t('web.register.isavecloud')}</Text>
          <Text style={styles.heroSubtitle}>{t('sidebar.tagline')}</Text>
        </View>
        <View style={styles.heroBadge}>
          <Text style={styles.heroBadgeText}>{t('m.dashboardScreen.isc')}</Text>
        </View>
      </View>

      <Text style={styles.greeting}>{t('m.dashboardScreen.hello')} {firstName(user.name)}</Text>

      <RecoveryScoreCard score={dashboardSummary?.recoveryScore ?? 0} />

      <Panel title={t('m.dashboardScreen.currentProtection')}>
        <View style={styles.planRow}>
          <View>
            <Text style={styles.smallLabel}>{t('web.backup.currentPlan')}</Text>
            <Text style={styles.planTitle}>{planName}</Text>
            <Text style={styles.body}>{t('m.dashboardScreen.trial')} {trialDaysRemaining} {t('m.dashboardScreen.daysRemaining')}</Text>
          </View>
          <SmallButton label={t('web.advanced.upgradePlan')} onPress={() => navigate('billing')} />
        </View>
      </Panel>

      <View style={styles.statsGrid}>
        <StatCard label={t('web.userProfileDropdown.devices')} value={dashboardSummary?.protectedDevices ?? limits.devices ?? 1} />
        <StatCard label={t('m.dashboardScreen.trusted')} value={dashboardSummary?.trustedDevices ?? 0} />
        <StatCard
          label={t('web.backup.storage')}
          value={
            dashboardSummary
              ? `${dashboardSummary.storage.usedGb.toFixed(1)}/${dashboardSummary.storage.totalGb} GB`
              : `${limits.storageGb ?? 3} GB`
          }
        />
        <StatCard
          label={t('m.dashboardScreen.lastSync')}
          value={dashboardSummary?.lastSync ? new Date(dashboardSummary.lastSync).toLocaleTimeString() : 'Never'}
        />
      </View>

      <Panel title={t('m.dashboardScreen.securityAlerts')}>
        <SecurityAlertsCard alerts={dashboardSummary?.alerts ?? []} />
      </Panel>

      <Panel title={t('web.dashboard.quickActions')}>
        <ActionGrid>
          <LargeAction label={t('nav.registerDevice')} onPress={() => navigate('register')} />
          <LargeAction label={t('web.protection.locateDevice')} onPress={() => navigate('devices')} variant="outline" />
          <LargeAction label={t('web.deviceListPanel.lostMode')} onPress={() => navigate('recovery')} variant="warning" />
          <LargeAction label={t('m.dashboardScreen.backupDevice')} onPress={() => navigate('storage')} variant="outline" />
          <LargeAction label={t('web.deviceSecurityActions.generateReport')} onPress={() => navigate('recovery')} />
        </ActionGrid>
      </Panel>

      <Panel title={t('m.dashboardScreen.deviceFocus')}>
        <Text style={styles.body}>
          {t('m.dashboardScreen.isavecloudProtectsOwnershipRecordsDevice')}
        </Text>
      </Panel>

      {dashboardSummary && dashboardSummary.activity.length > 0 ? (
        <Panel title={t('web.activity.recentActivity')}>
          {dashboardSummary.activity.map(item => (
            <TimelineItem key={item.id} title={tx(item.title)} time={new Date(item.createdAt).toLocaleString()} />
          ))}
        </Panel>
      ) : null}
    </>
  );
}

function RecoveryScreen({
  addActivity,
  plan,
  token,
  userId,
}: {
  addActivity: (item: string) => void;
  plan: Plan;
  token: string;
  userId: string;
}) {
  const {t} = useI18n();
  const [currentDeviceId] = useState(() => `mobile-${userId}`);
  const [currentLocation, setCurrentLocation] = useState<DeviceLocation | null>(
    null,
  );
  const [currentRoute, setCurrentRoute] = useState<DeviceLocation[]>([]);
  const [trackedLocation, setTrackedLocation] = useState<DeviceLocation | null>(
    null,
  );
  const [trackedRoute, setTrackedRoute] = useState<DeviceLocation[]>([]);
  const [activeCase, setActiveCase] = useState<RecoveryCase | null>(null);
  const [loadingRecovery, setLoadingRecovery] = useState(true);
  const [showPolicePreview, setShowPolicePreview] = useState(false);
  const selectedDeviceId =
    activeCase?.lostModeTargetDeviceId || activeCase?.deviceId || currentDeviceId;
  const isSameDevice = currentDeviceId === selectedDeviceId;
  const displayLocation = isSameDevice ? currentLocation : trackedLocation;
  const displayRoute = isSameDevice ? currentRoute : trackedRoute;
  const normalizedPlan = normalizePlan(plan);
  const caseNumber = activeCase?.caseNumber || 'RC-2026-001';
  const canPreviewPoliceReport = useMemo(() => {
    if (!activeCase) return false;

    return (
      !isSameDevice &&
      activeCase.policeReportReady === true &&
      activeCase.lostModeTriggeredFrom === 'desktop_web' &&
      activeCase.lostModeTargetDeviceId === selectedDeviceId
    );
  }, [activeCase, isSameDevice, selectedDeviceId]);

  useEffect(() => {
    let cancelled = false;

    async function loadRecoveryData() {
      try {
        const query =
          activeCase?.deviceId && activeCase.deviceId !== currentDeviceId
            ? `?deviceId=${encodeURIComponent(activeCase.deviceId)}`
            : '';
        const data = await apiRequest<MobileRecoveryResponse>(
          `/mobile/recovery/active${query}`,
          {token},
        );
        if (!cancelled) {
          setActiveCase(data.case);
          setTrackedLocation(data.lastLocation);
          setTrackedRoute(Array.isArray(data.route) ? data.route : []);
        }
      } catch {
        if (!cancelled) {
          setTrackedLocation(null);
          setTrackedRoute([]);
        }
      } finally {
        if (!cancelled) {
          setLoadingRecovery(false);
        }
      }
    }

    void loadRecoveryData();
    const timer = setInterval(loadRecoveryData, 10000);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeCase?.deviceId, currentDeviceId, token]);

  useEffect(() => {
    let cancelled = false;
    let subscription: Location.LocationSubscription | null = null;

    async function startRealtimeLocation() {
      const permission = await Location.requestForegroundPermissionsAsync();

      if (cancelled) return;

      if (permission.status !== 'granted') {
        Alert.alert(t('m.dashboardScreen.locationRequired'), t('m.dashboardScreen.locationPermissionIsRequired'));
        return;
      }

      subscription = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.High,
          distanceInterval: 5,
          timeInterval: 5000,
        },
        position => {
          const point: DeviceLocation = {
            accuracy: position.coords.accuracy ?? undefined,
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            updatedAt: new Date().toISOString(),
          };

          setCurrentLocation(point);
          setCurrentRoute(route => [...route.slice(-20), point]);

          apiRequest('/mobile/location/heartbeat', {
            body: {
              accuracy: point.accuracy,
              deviceId: currentDeviceId,
              latitude: point.latitude,
              longitude: point.longitude,
            },
            method: 'POST',
            token,
          }).catch(() => {});
        },
      );
    }

    void startRealtimeLocation();

    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, [currentDeviceId, token]);

  function handlePoliceReportPreview() {
    if (!canPreviewPoliceReport) {
      Alert.alert(
        t('web.enterpriseFileViewer.previewUnavailable'),
        t('m.dashboardScreen.policeReportPreviewIsAvailable'),
      );
      return;
    }

    setShowPolicePreview(true);
    addActivity('Police report preview opened on mobile');
  }

  const nativeMaps = getNativeMaps();
  const MapView = nativeMaps?.default;
  const Marker = nativeMaps?.Marker;
  const Polyline = nativeMaps?.Polyline;
  const providerGoogle = nativeMaps?.PROVIDER_GOOGLE;

  return (
    <ScreenFrame title={t('web.recovery.recoveryCenter')} subtitle={t('m.dashboardScreen.casesLocationHistoryReportsEvidence')}>
      <View style={styles.statusCard}>
        <View style={styles.rowBetween}>
          <View style={styles.statusTextWrap}>
            {activeCase?.deviceId ? <DeviceImage deviceId={activeCase.deviceId} size={44} /> : null}
            <Text style={styles.statusSmallLabel}>{t('m.activeCaseSummary.activeCase')}</Text>
            <Text style={styles.statusCaseTitle}>
              {activeCase?.caseNumber || t('m.activeCaseSummary.noActiveCase')}
            </Text>
            <Text style={styles.statusMuted}>
              {activeCase?.deviceName || (isSameDevice ? t('m.dashboardScreen.thisMobileDevice') : t('m.dashboardScreen.noDeviceSelected'))}
            </Text>
          </View>
          <View style={styles.statusPill}>
            <Text style={styles.statusPillText}>
              {(activeCase?.status || 'safe').toUpperCase()}
            </Text>
          </View>
        </View>
      </View>

      <View style={styles.nativeMapCard}>
        <View style={styles.nativeMapHeader}>
          <Text style={styles.cardTitle}>{t('m.liveLocationCard.liveLocation')}</Text>
          <Text style={styles.body}>
            {displayLocation
              ? `Updated ${new Date(displayLocation.updatedAt).toLocaleTimeString()}`
              : loadingRecovery
                ? t('m.dashboardScreen.syncingLocationSignal')
                : t('m.liveLocationCard.waitingForSignal')}
          </Text>
        </View>

        {displayLocation && MapView && Marker && Polyline ? (
          <MapView
            provider={providerGoogle}
            style={styles.nativeMap}
            showsUserLocation={isSameDevice}
            showsMyLocationButton={false}
            showsCompass={false}
            toolbarEnabled={false}
            initialRegion={{
              latitude: displayLocation.latitude,
              latitudeDelta: 0.01,
              longitude: displayLocation.longitude,
              longitudeDelta: 0.01,
            }}
            region={{
              latitude: displayLocation.latitude,
              latitudeDelta: 0.01,
              longitude: displayLocation.longitude,
              longitudeDelta: 0.01,
            }}>
            <Marker
              coordinate={{
                latitude: displayLocation.latitude,
                longitude: displayLocation.longitude,
              }}
              description={
                isSameDevice
                  ? t('m.dashboardScreen.liveLocationFromThisPhone')
                  : t('m.dashboardScreen.lastKnownLocation')
              }
              title={isSameDevice ? t('m.dashboardScreen.thisDevice') : t('m.dashboardScreen.trackedDevice')}
            />

            {displayRoute.length > 1 ? (
              <Polyline
                coordinates={displayRoute.map(point => ({
                  latitude: point.latitude,
                  longitude: point.longitude,
                }))}
                strokeColor="#2563ff"
                strokeWidth={4}
              />
            ) : null}
          </MapView>
        ) : displayLocation ? (
          <View style={styles.mapEmpty}>
            <Text style={styles.mapEmptyIcon}>⌖</Text>
            <Text style={styles.body}>
              {t('m.dashboardScreen.liveCoordinates')} {displayLocation.latitude.toFixed(5)},{' '}
              {displayLocation.longitude.toFixed(5)}
            </Text>
            <Text style={styles.body}>
              {t('m.dashboardScreen.webPreviewModeHidesNative')}
            </Text>
          </View>
        ) : (
          <View style={styles.mapEmpty}>
            <Text style={styles.mapEmptyIcon}>⌖</Text>
            <Text style={styles.body}>{t('m.liveLocationCard.noLocationSignalYet')}</Text>
          </View>
        )}

        {isSameDevice ? (
          <Text style={styles.lockNote}>
            {t('m.dashboardScreen.thisDeviceCanReportAnd')}
          </Text>
        ) : null}
      </View>

      <Panel title={t('m.dashboardScreen.activeCases')}>
        <Text style={styles.caseNumber}>{t('m.recoveryCaseCard.case')}{caseNumber}</Text>
        <Text style={styles.body}>
          {t('web.registerDevice.status')} {activeCase?.status || t('m.dashboardScreen.investigating')}
        </Text>
        <Text style={styles.body}>{t('m.dashboardScreen.plan')} {normalizedPlan}</Text>
        <ActionGrid>
          <LargeAction label="Tracking view unavailable" disabled onPress={() => {}} />
          <LargeAction
            disabled={!canPreviewPoliceReport}
            label={
              canPreviewPoliceReport
                ? t('m.dashboardScreen.previewPoliceReport')
                : t('m.dashboardScreen.policeReportLocked')
            }
            onPress={handlePoliceReportPreview}
            variant="outline"
          />
          <LargeAction label="Evidence package unavailable" disabled onPress={() => {}} variant="outline" />
          <LargeAction label="Recovery contacts unavailable" disabled onPress={() => {}} variant="outline" />
        </ActionGrid>
        {!canPreviewPoliceReport ? (
          <Text style={styles.lockNote}>
            {t('m.dashboardScreen.policeReportPreviewUnlocksOn')}
          </Text>
        ) : null}
      </Panel>

      {showPolicePreview && canPreviewPoliceReport ? (
        <Panel title={t('web.policeReportPreview.policeReportPreview')}>
          <View style={styles.reportPreviewBox}>
            <Text style={styles.reportHeading}>{t('m.dashboardScreen.isavecloudRecoveryPoliceReport')}</Text>
            <ReportLine label={t('m.deviceCard.case')} value={caseNumber} />
            <ReportLine
              label={t('web.advanced.status')}
              value={activeCase?.status || 'Investigating'}
            />
            <ReportLine
              label={t('web.dashboard.device')}
              value={activeCase?.deviceName || 'Registered Device'}
            />
            <ReportLine
              label={t('m.dashboardScreen.lastLocation')}
              value={
                displayLocation
                  ? `${formatCoordinate(displayLocation.latitude)}, ${formatCoordinate(displayLocation.longitude)}`
                  : t('m.dashboardScreen.awaitingLiveDeviceLocation')
              }
            />
            <ReportLine
              label={t('web.deviceHeartbeatCard.updated')}
              value={formatLocationTime(displayLocation)}
            />
            <Text style={styles.previewNotice}>
              {t('m.dashboardScreen.previewOnlyOnMobileExport')}
            </Text>
          </View>
        </Panel>
      ) : null}
    </ScreenFrame>
  );
}

function ReportLine({label, value}: {label: string; value: string}) {
  const {tx} = useI18n();
  return (
    <View style={styles.reportLine}>
      <Text style={styles.reportLabel}>{tx(label)}</Text>
      <Text style={styles.reportValue}>{value}</Text>
    </View>
  );
}

function formatCoordinate(value: number) {
  return Number.isFinite(value) ? value.toFixed(5) : 'N/A';
}

function formatLocationTime(location?: DeviceLocation | null) {
  const value = location?.updatedAt;
  if (!value) {
    return 'waiting for heartbeat';
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return String(value);
  }
  return date.toLocaleString();
}

function normalizePlan(plan: Plan | string): Plan {
  const value = String(plan || '').toLowerCase();
  if (value === 'enterprise') return 'enterprise';
  if (value === 'pro' || value === 'professional') return 'pro';
  if (value === 'basic' || value === 'personal') return 'basic';
  return 'trial';
}

function MoreScreen({
  onNavigate,
  onSignOut,
  planName,
  user,
}: {
  onNavigate: (screen: ActiveScreen) => void;
  onSignOut: () => void;
  planName: string;
  user: AuthSession['user'];
}) {
  const {t} = useI18n();
  return (
    <ScreenFrame title={t('web.deviceMoreMenu.more')} subtitle={t('m.dashboardScreen.accountBillingActivitySettingsSupport')}>
      <Panel title={t('web.activity.account')}>
        <View style={styles.profileRow}>
          <View style={styles.profileAvatar}>
            <Text style={styles.profileAvatarText}>{firstName(user.name).slice(0, 1).toUpperCase()}</Text>
          </View>
          <View style={styles.profileText}>
            <Text style={styles.profileName}>{user.name}</Text>
            <Text style={styles.body}>{user.email}</Text>
          </View>
          <Text style={styles.planPill}>{planName}</Text>
        </View>
      </Panel>

      <MenuItem label={t('m.dashboardScreen.profile')} detail={t('m.dashboardScreen.accountIdentityAndOwnerDetails')} onPress={() => onNavigate('profile')} />
      <MenuItem label={t('web.billingPageClient.billing')} detail={t('m.dashboardScreen.plansSubscriptionPaymentAndInvoices')} onPress={() => onNavigate('billing')} />
      <MenuItem label={t('web.backup.storage')} detail={t('m.dashboardScreen.storageBackupsAndVaultUsage')} onPress={() => onNavigate('storage')} />
      <MenuItem label={t('web.files.activityLog')} detail={t('m.dashboardScreen.auditTimelineAndAccountEvents')} onPress={() => onNavigate('activity')} />
      <MenuItem label={t('nav.settings')} detail={t('m.dashboardScreen.securityDevicesNotificationsBackupPrivacy')} onPress={() => onNavigate('settings')} />
      <MenuItem label={t('nav.support')} detail={t('m.dashboardScreen.helpCenterLiveChatEmail')} onPress={() => onNavigate('support')} />
      <MenuItem label={t('language.title')} detail={t('language.description')} onPress={() => onNavigate('language')} />
      <MenuItem label={t('m.dashboardScreen.about')} detail={t('m.dashboardScreen.versionSecurityStandardAndPlatform')} onPress={() => onNavigate('about')} />
      <MenuItem label={t('m.dashboardScreen.logout')} detail={t('m.dashboardScreen.endThisMobileSession')} onPress={onSignOut} danger />
    </ScreenFrame>
  );
}

function BillingScreen({
  onBack,
  planName,
  trialDaysRemaining,
  upgradePlan,
}: {
  onBack: () => void;
  planName: string;
  trialDaysRemaining: number;
  upgradePlan: (plan: string) => void;
}) {
  const {t} = useI18n();
  return (
    <ScreenFrame title={t('web.billingPageClient.billing')} subtitle={t('m.dashboardScreen.currentPlanTrialStatusSubscription')} onBack={onBack}>
      <Panel title={t('web.dashboard.subscription')}>
        <Text style={styles.smallLabel}>{t('web.backup.currentPlan')}</Text>
        <Text style={styles.planTitle}>{planName}</Text>
        <Text style={styles.body}>{t('m.dashboardScreen.freeTrial')} {trialDaysRemaining} {t('m.dashboardScreen.daysRemaining')}</Text>
        <LargeAction label={t('web.advanced.upgradePlan')} onPress={() => upgradePlan('Pro')} />
      </Panel>
      <Panel title={t('m.dashboardScreen.availablePlans')}>
        <PlanRow name="Basic" price="$9.99 / month" onPress={() => upgradePlan('Basic')} />
        <PlanRow name="Pro" price="$29.99 / month" onPress={() => upgradePlan('Pro')} featured />
        <PlanRow name="Enterprise" price="$99.99 / month" onPress={() => upgradePlan('Enterprise')} />
      </Panel>
    </ScreenFrame>
  );
}

function StorageScreen({
  limits,
  onBack,
  onBackup,
}: {
  limits: any;
  onBack: () => void;
  onBackup: () => void;
}) {
  const {t} = useI18n();
  return (
    <ScreenFrame title={t('web.backup.storage')} subtitle={t('m.dashboardScreen.cloudStorageBackupHistoryAnd')} onBack={onBack}>
      <Panel title={t('m.dashboardScreen.vaultUsage')}>
        <Text style={styles.planTitle}>{limits.storageGb ?? 3} {t('web.advanced.gb')}</Text>
        <Text style={styles.body}>{t('m.dashboardScreen.secureStorageIncludedWithYour')}</Text>
        <View style={styles.progressTrack}>
          <View style={styles.progressFill} />
        </View>
        <LargeAction label={t('m.dashboardScreen.backupDevice')} onPress={onBackup} />
      </Panel>
    </ScreenFrame>
  );
}

function ProfileScreen({
  onBack,
  planName,
  user,
}: {
  onBack: () => void;
  planName: string;
  user: AuthSession['user'];
}) {
  const {t} = useI18n();
  return (
    <ScreenFrame title={t('m.dashboardScreen.profile')} subtitle={t('m.dashboardScreen.ownerIdentityAndAccountVerification')} onBack={onBack}>
      <Panel title={t('web.enterpriseFileViewer.owner')}>
        <Text style={styles.planTitle}>{user.name}</Text>
        <Text style={styles.body}>{user.email}</Text>
        <Text style={styles.statusLine}>{t('m.dashboardScreen.verificationStatusVerified')}</Text>
        <Text style={styles.statusLine}>{t('m.dashboardScreen.plan')} {planName}</Text>
      </Panel>
    </ScreenFrame>
  );
}

function AboutScreen({onBack}: {onBack: () => void}) {
  const {t} = useI18n();
  return (
    <ScreenFrame title={t('m.dashboardScreen.about')} subtitle={t('m.dashboardScreen.isavecloudMobileProtectionPlatform')} onBack={onBack}>
      <Panel title={t('web.register.isavecloud')}>
        <Text style={styles.body}>{t('m.dashboardScreen.mobileVersion110')}</Text>
        <Text style={styles.body}>{t('m.dashboardScreen.securityStandardEccH')}</Text>
        <Text style={styles.body}>{t('m.dashboardScreen.platformDeviceSecurityRecoveryProtection')}</Text>
      </Panel>
    </ScreenFrame>
  );
}

function LanguageScreen({onBack}: {onBack: () => void}) {
  const {t, locale, locales, setLocale} = useI18n();
  return (
    <ScreenFrame title={t('language.title')} subtitle={t('language.description')} onBack={onBack}>
      {locales.map(option => (
        <Pressable
          key={option.code}
          accessibilityRole="radio"
          accessibilityState={{selected: option.code === locale}}
          onPress={() => setLocale(option.code)}
          style={({pressed}) => [styles.menuItem, pressed && styles.pressed]}>
          <View style={styles.menuText}>
            <Text style={styles.menuLabel}>{option.label}</Text>
          </View>
          <Text style={styles.menuChevron}>{option.code === locale ? '✓' : ''}</Text>
        </Pressable>
      ))}
    </ScreenFrame>
  );
}

function ScreenFrame({
  children,
  onBack,
  subtitle,
  title,
}: {
  children: React.ReactNode;
  onBack?: () => void;
  subtitle: string;
  title: string;
}) {
  const {t, tx} = useI18n();
  return (
    <>
      <View style={styles.screenHeader}>
        {onBack ? (
          <Pressable
            accessibilityRole="button"
            onPress={onBack}
            style={({pressed}) => [styles.backButton, pressed && styles.pressed]}>
            <Text style={styles.backButtonText}>{t('web.advanced.back')}</Text>
          </Pressable>
        ) : null}
        <Text style={styles.screenTitle}>{tx(title)}</Text>
        <Text style={styles.screenSubtitle}>{tx(subtitle)}</Text>
      </View>
      {children}
    </>
  );
}

function Panel({children, title}: {children: React.ReactNode; title: string}) {
  const {tx} = useI18n();
  return (
    <View style={styles.panel}>
      <Text style={styles.panelTitle}>{tx(title)}</Text>
      {children}
    </View>
  );
}

function StatCard({label, value}: {label: string; value: string | number}) {
  const {tx} = useI18n();
  return (
    <View style={styles.statCard}>
      <Text style={styles.statLabel}>{tx(label)}</Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );
}

function ActionGrid({children}: {children: React.ReactNode}) {
  return <View style={styles.actionGrid}>{children}</View>;
}

function LargeAction({
  disabled = false,
  label,
  onPress,
  variant = 'primary',
}: {
  disabled?: boolean;
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'outline' | 'warning';
}) {
  const {tx} = useI18n();
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({pressed}) => [
        styles.largeAction,
        variant === 'outline' && styles.largeActionOutline,
        variant === 'warning' && styles.largeActionWarning,
        disabled && styles.largeActionDisabled,
        pressed && !disabled && styles.pressed,
      ]}>
      <Text
        style={[
          styles.largeActionText,
          variant === 'outline' && styles.largeActionTextOutline,
          disabled && styles.largeActionTextDisabled,
        ]}>
        {tx(label)}
      </Text>
    </Pressable>
  );
}

function SmallButton({label, onPress}: {label: string; onPress: () => void}) {
  const {tx} = useI18n();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({pressed}) => [styles.smallButton, pressed && styles.pressed]}>
      <Text style={styles.smallButtonText}>{tx(label)}</Text>
    </Pressable>
  );
}

function MenuItem({
  danger,
  detail,
  label,
  onPress,
}: {
  danger?: boolean;
  detail: string;
  label: string;
  onPress: () => void;
}) {
  const {tx} = useI18n();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({pressed}) => [styles.menuItem, pressed && styles.pressed]}>
      <View style={styles.menuText}>
        <Text style={[styles.menuLabel, danger && styles.dangerText]}>{tx(label)}</Text>
        <Text style={styles.menuDetail}>{detail}</Text>
      </View>
      <Text style={[styles.menuChevron, danger && styles.dangerText]}>{'>'}</Text>
    </Pressable>
  );
}

function FilterPills({active, labels, onSelect}: {active: string; labels: readonly string[]; onSelect: (label: string) => void}) {
  const {tx} = useI18n();
  return (
    <View style={styles.filters}>
      {labels.map(label => {
        const selected = label === active;
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{selected}}
            key={label}
            hitSlop={{top: 6, bottom: 6, left: 2, right: 2}}
            onPress={() => onSelect(label)}
            style={({pressed}) => [styles.filterPill, selected && styles.filterPillActive, pressed && styles.pressed]}>
            <Text style={[styles.filterText, selected && styles.filterTextActive]}>{tx(label)}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function TimelineItem({time, title}: {time: string; title: string}) {
  const {tx} = useI18n();
  return (
    <View style={styles.timelineItem}>
      <Text style={styles.timelineTime}>{time}</Text>
      <Text style={styles.timelineTitle}>{tx(title)}</Text>
    </View>
  );
}

function PlanRow({
  featured,
  name,
  onPress,
  price,
}: {
  featured?: boolean;
  name: string;
  onPress: () => void;
  price: string;
}) {
  const {t} = useI18n();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({pressed}) => [styles.planOption, featured && styles.planFeatured, pressed && styles.pressed]}>
      <View>
        <Text style={styles.planOptionName}>{name}</Text>
        <Text style={styles.body}>{price}</Text>
      </View>
      <Text style={styles.planOptionAction}>{t('m.dashboardScreen.choose')}</Text>
    </Pressable>
  );
}

function firstName(name: string) {
  return String(name || 'User').trim().split(/\s+/)[0] || 'User';
}

const styles = StyleSheet.create({
  shell: {
    backgroundColor: '#eef4ff',
    flex: 1,
  },
  content: {
    gap: 10,
    padding: 12,
    paddingBottom: 16,
  },
  hero: {
    alignItems: 'center',
    backgroundColor: '#0f2a5f',
    borderRadius: 22,
    flexDirection: 'row',
    justifyContent: 'space-between',
    padding: 22,
  },
  heroLogo: {
    color: '#ffffff',
    fontSize: 30,
    fontWeight: '900',
  },
  heroSubtitle: {
    color: '#cfe0ff',
    fontSize: 16,
    marginTop: 6,
  },
  heroBadge: {
    alignItems: 'center',
    backgroundColor: '#2563ff',
    borderRadius: 20,
    height: 56,
    justifyContent: 'center',
    width: 56,
  },
  heroBadgeText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '900',
  },
  greeting: {
    color: '#071836',
    fontSize: 28,
    fontWeight: '900',
  },
  panel: {
    backgroundColor: '#ffffff',
    borderColor: '#c9d8f0',
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
  },
  panelTitle: {
    color: '#0f3fb6',
    fontSize: 16,
    fontWeight: '900',
    marginBottom: 8,
  },
  planRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 14,
    justifyContent: 'space-between',
  },
  smallLabel: {
    color: '#64748b',
    fontSize: 12,
    fontWeight: '900',
    textTransform: 'uppercase',
  },
  planTitle: {
    color: '#061b46',
    fontSize: 25,
    fontWeight: '900',
    marginTop: 5,
  },
  body: {
    color: '#42577a',
    fontSize: 13,
    lineHeight: 18,
    marginTop: 3,
  },
  smallButton: {
    alignItems: 'center',
    backgroundColor: '#2563ff',
    borderRadius: 14,
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: 14,
  },
  smallButtonText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '900',
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  statCard: {
    backgroundColor: '#ffffff',
    borderColor: '#c9d8f0',
    borderRadius: 18,
    borderWidth: 1,
    flexBasis: '48%',
    flexGrow: 1,
    padding: 16,
  },
  statLabel: {
    color: '#5f7191',
    fontSize: 12,
    fontWeight: '900',
    textTransform: 'uppercase',
  },
  statValue: {
    color: '#071836',
    fontSize: 26,
    fontWeight: '900',
    marginTop: 8,
  },
  actionGrid: {
    gap: 10,
  },
  largeAction: {
    alignItems: 'center',
    backgroundColor: '#2563ff',
    borderRadius: 16,
    justifyContent: 'center',
    minHeight: 56,
    paddingHorizontal: 14,
  },
  largeActionOutline: {
    backgroundColor: '#ffffff',
    borderColor: '#c9d8f0',
    borderWidth: 1,
  },
  largeActionWarning: {
    backgroundColor: '#f97316',
  },
  largeActionDisabled: {
    backgroundColor: '#f1f5f9',
    borderColor: '#dbe5f4',
    borderWidth: 1,
    opacity: 0.72,
  },
  largeActionText: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '900',
  },
  largeActionTextOutline: {
    color: '#0f56ff',
  },
  largeActionTextDisabled: {
    color: '#94a3b8',
  },
  screenHeader: {
    gap: 2,
  },
  screenTitle: {
    color: '#071836',
    fontSize: 22,
    fontWeight: '900',
  },
  screenSubtitle: {
    color: '#42577a',
    fontSize: 12,
    lineHeight: 16,
  },
  backButton: {
    alignSelf: 'flex-start',
    borderColor: '#c9d8f0',
    borderRadius: 10,
    borderWidth: 1,
    marginBottom: 2,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  backButtonText: {
    color: '#0f56ff',
    fontWeight: '900',
  },
  statusCard: {
    backgroundColor: '#082f6f',
    borderRadius: 22,
    padding: 18,
  },
  rowBetween: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: 12,
    justifyContent: 'space-between',
  },
  statusTextWrap: {
    flex: 1,
  },
  statusSmallLabel: {
    color: '#93c5fd',
    fontSize: 12,
    fontWeight: '900',
  },
  statusCaseTitle: {
    color: '#ffffff',
    fontSize: 20,
    fontWeight: '900',
    marginTop: 8,
  },
  statusMuted: {
    color: '#dbeafe',
    fontSize: 15,
    marginTop: 4,
  },
  statusPill: {
    backgroundColor: '#ef4444',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  statusPillText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '900',
  },
  nativeMapCard: {
    backgroundColor: '#ffffff',
    borderColor: '#cfe0ff',
    borderRadius: 22,
    borderWidth: 1,
    overflow: 'hidden',
  },
  nativeMapHeader: {
    padding: 18,
  },
  cardTitle: {
    color: '#0047c7',
    fontSize: 22,
    fontWeight: '900',
  },
  nativeMap: {
    height: 240,
    width: '100%',
  },
  mapEmpty: {
    alignItems: 'center',
    backgroundColor: '#d8f2ff',
    height: 220,
    justifyContent: 'center',
  },
  mapEmptyIcon: {
    color: '#2563ff',
    fontSize: 38,
    fontWeight: '900',
    marginBottom: 8,
  },
  mapPreview: {
    backgroundColor: '#b7e5f2',
    borderColor: '#a7c2f3',
    borderRadius: 22,
    borderWidth: 1,
    height: 210,
    overflow: 'hidden',
    padding: 18,
  },
  mapHeaderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    zIndex: 2,
  },
  mapTitle: {
    color: '#061b46',
    fontSize: 18,
    fontWeight: '900',
  },
  mapStatusPill: {
    backgroundColor: '#ecfeff',
    borderColor: '#67e8f9',
    borderRadius: 999,
    borderWidth: 1,
    color: '#075985',
    fontSize: 11,
    fontWeight: '900',
    overflow: 'hidden',
    paddingHorizontal: 10,
    paddingVertical: 5,
    textTransform: 'uppercase',
  },
  mapGrid: {
    backgroundColor: '#9ed8e6',
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  mapOceanBandA: {
    backgroundColor: 'rgba(15, 111, 170, 0.16)',
    bottom: 34,
    height: 32,
    left: 0,
    position: 'absolute',
    right: 0,
    transform: [{rotate: '-8deg'}],
  },
  mapOceanBandB: {
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    height: 24,
    left: -20,
    position: 'absolute',
    right: -20,
    top: 72,
    transform: [{rotate: '12deg'}],
  },
  mapLandNorthAmerica: {
    backgroundColor: '#d8f2c2',
    borderColor: '#93c982',
    borderRadius: 34,
    borderWidth: 1,
    height: 82,
    left: 24,
    position: 'absolute',
    top: 54,
    transform: [{rotate: '-18deg'}],
    width: 96,
  },
  mapLandSouthAmerica: {
    backgroundColor: '#dff5c8',
    borderColor: '#93c982',
    borderRadius: 30,
    borderWidth: 1,
    height: 74,
    left: 92,
    position: 'absolute',
    top: 126,
    transform: [{rotate: '24deg'}],
    width: 44,
  },
  mapLandEuropeAfrica: {
    backgroundColor: '#f8edc5',
    borderColor: '#dec56d',
    borderRadius: 36,
    borderWidth: 1,
    height: 118,
    left: '48%',
    position: 'absolute',
    top: 54,
    transform: [{rotate: '9deg'}],
    width: 76,
  },
  mapLandAsia: {
    backgroundColor: '#d9f0c5',
    borderColor: '#93c982',
    borderRadius: 38,
    borderWidth: 1,
    height: 98,
    position: 'absolute',
    right: 26,
    top: 44,
    transform: [{rotate: '-7deg'}],
    width: 96,
  },
  mapMeridian: {
    backgroundColor: 'rgba(7, 24, 54, 0.12)',
    bottom: 0,
    left: '50%',
    position: 'absolute',
    top: 0,
    width: 1,
  },
  mapParallel: {
    backgroundColor: 'rgba(7, 24, 54, 0.12)',
    height: 1,
    left: 0,
    position: 'absolute',
    right: 0,
    top: '54%',
  },
  liveMapMarker: {
    alignItems: 'center',
    backgroundColor: 'rgba(37, 99, 255, 0.2)',
    borderColor: '#ffffff',
    borderRadius: 16,
    borderWidth: 2,
    height: 32,
    justifyContent: 'center',
    marginLeft: -16,
    marginTop: -16,
    position: 'absolute',
    width: 32,
    zIndex: 3,
  },
  liveMapMarkerCore: {
    backgroundColor: '#0f56ff',
    borderRadius: 8,
    height: 16,
    width: 16,
  },
  mapCoordinatePanel: {
    backgroundColor: 'rgba(255, 255, 255, 0.9)',
    borderColor: '#c9d8f0',
    borderRadius: 16,
    borderWidth: 1,
    bottom: 14,
    left: 14,
    padding: 12,
    position: 'absolute',
    right: 14,
    zIndex: 2,
  },
  mapLocationName: {
    color: '#061b46',
    fontSize: 14,
    fontWeight: '900',
  },
  mapLocationDetail: {
    color: '#42577a',
    fontSize: 12,
    fontWeight: '700',
    marginTop: 3,
  },
  caseNumber: {
    color: '#061b46',
    fontSize: 18,
    fontWeight: '900',
  },
  lockNote: {
    color: '#64748b',
    fontSize: 13,
    lineHeight: 19,
    marginTop: 12,
  },
  reportPreviewBox: {
    backgroundColor: '#f8fbff',
    borderColor: '#c9d8f0',
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
  },
  reportHeading: {
    color: '#061b46',
    fontSize: 16,
    fontWeight: '900',
    marginBottom: 10,
  },
  reportLine: {
    borderBottomColor: '#e2e8f0',
    borderBottomWidth: 1,
    flexDirection: 'row',
    gap: 12,
    justifyContent: 'space-between',
    paddingVertical: 8,
  },
  reportLabel: {
    color: '#64748b',
    fontSize: 12,
    fontWeight: '900',
    textTransform: 'uppercase',
  },
  reportValue: {
    color: '#071836',
    flex: 1,
    fontSize: 13,
    fontWeight: '800',
    textAlign: 'right',
  },
  previewNotice: {
    color: '#0f3fb6',
    fontSize: 13,
    fontWeight: '800',
    lineHeight: 19,
    marginTop: 12,
  },
  profileRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
  },
  profileAvatar: {
    alignItems: 'center',
    backgroundColor: '#2563ff',
    borderRadius: 18,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  profileAvatarText: {
    color: '#ffffff',
    fontWeight: '900',
  },
  profileText: {
    flex: 1,
  },
  profileName: {
    color: '#061b46',
    fontSize: 15,
    fontWeight: '900',
  },
  planPill: {
    backgroundColor: '#dbeafe',
    borderRadius: 999,
    color: '#0f56ff',
    fontSize: 11,
    fontWeight: '900',
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  menuItem: {
    alignItems: 'center',
    backgroundColor: '#ffffff',
    borderColor: '#d2def1',
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 10,
    minHeight: 52,
    padding: 10,
  },
  menuText: {
    flex: 1,
  },
  menuLabel: {
    color: '#061b46',
    fontSize: 15,
    fontWeight: '900',
  },
  menuDetail: {
    color: '#64748b',
    fontSize: 12,
    lineHeight: 16,
    marginTop: 1,
  },
  menuChevron: {
    color: '#0f56ff',
    fontSize: 16,
    fontWeight: '900',
  },
  dangerText: {
    color: '#b42318',
  },
  filters: {
    gap: 4,
    paddingRight: 0,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
  },
  filterPill: {
    backgroundColor: '#ffffff',
    borderColor: '#c9d8f0',
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 5,
    paddingVertical: 6,
  },
  filterPillActive: {
    backgroundColor: '#2563ff',
    borderColor: '#2563ff',
  },
  filterText: {
    color: '#234264',
    fontSize: 12,
    fontWeight: '900',
  },
  filterTextActive: {
    color: '#ffffff',
  },
  timelineItem: {
    borderColor: '#d2def1',
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 6,
    padding: 9,
  },
  timelineTime: {
    color: '#64748b',
    fontSize: 11,
    fontWeight: '900',
  },
  timelineTitle: {
    color: '#061b46',
    fontSize: 13,
    fontWeight: '900',
    marginTop: 2,
  },
  planOption: {
    alignItems: 'center',
    borderColor: '#d2def1',
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 10,
    padding: 14,
  },
  planFeatured: {
    borderColor: '#2563ff',
    borderWidth: 2,
  },
  planOptionName: {
    color: '#061b46',
    fontSize: 17,
    fontWeight: '900',
  },
  planOptionAction: {
    color: '#0f56ff',
    fontWeight: '900',
  },
  progressTrack: {
    backgroundColor: '#dbeafe',
    borderRadius: 999,
    height: 12,
    marginVertical: 16,
    overflow: 'hidden',
  },
  progressFill: {
    backgroundColor: '#2563ff',
    height: '100%',
    width: '38%',
  },
  statusLine: {
    color: '#0c7a3b',
    fontSize: 14,
    fontWeight: '900',
    marginTop: 10,
  },
  // In normal flow (not absolute) so it is always docked to the bottom edge and the
  // scrolling content ends above it. Bottom padding comes from the real safe-area inset.
  bottomNav: {
    alignItems: 'center',
    backgroundColor: '#ffffff',
    borderColor: '#d2def1',
    borderTopWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingHorizontal: 6,
    paddingTop: 4,
  },
  navItem: {
    alignItems: 'center',
    borderRadius: 12,
    flex: 1,
    gap: 1,
    justifyContent: 'center',
    minHeight: 46,
  },
  navItemActive: {
    backgroundColor: '#eaf1ff',
  },
  glyphBox: {
    alignItems: 'center',
    height: 24,
    justifyContent: 'center',
    width: 30,
  },
  glyphIdle: {
    borderColor: '#64748b',
  },
  glyphActive: {
    borderColor: '#0f56ff',
  },
  homeRoof: {
    borderLeftWidth: 2,
    borderTopWidth: 2,
    height: 13,
    position: 'absolute',
    top: 3,
    transform: [{rotate: '45deg'}],
    width: 13,
  },
  homeBody: {
    borderBottomWidth: 2,
    borderLeftWidth: 2,
    borderRightWidth: 2,
    borderTopWidth: 2,
    height: 12,
    marginTop: 8,
    width: 17,
  },
  phoneGlyph: {
    alignItems: 'center',
    borderRadius: 5,
    borderWidth: 2,
    height: 22,
    justifyContent: 'flex-end',
    paddingBottom: 3,
    width: 14,
  },
  phoneGlyphDot: {
    borderRadius: 2,
    borderWidth: 2,
    height: 4,
    width: 4,
  },
  pinGlyph: {
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 2,
    height: 18,
    justifyContent: 'center',
    width: 18,
  },
  pinDot: {
    borderRadius: 3,
    borderWidth: 2,
    height: 6,
    width: 6,
  },
  pinStem: {
    borderLeftWidth: 2,
    height: 7,
    marginTop: -2,
  },
  familyHead: {
    borderRadius: 5,
    borderWidth: 2,
    height: 10,
    position: 'absolute',
    top: 3,
    width: 10,
  },
  familyHeadLeft: {
    left: 3,
  },
  familyHeadCenter: {
    top: 0,
  },
  familyHeadRight: {
    right: 3,
  },
  familyBase: {
    borderBottomWidth: 2,
    borderLeftWidth: 2,
    borderRightWidth: 2,
    borderTopWidth: 2,
    borderTopLeftRadius: 10,
    borderTopRightRadius: 10,
    height: 10,
    marginTop: 11,
    width: 25,
  },
  moreBar: {
    borderTopWidth: 2,
    marginVertical: 2,
    width: 22,
  },
  navLabel: {
    color: '#64748b',
    fontSize: 10,
    fontWeight: '900',
  },
  navLabelActive: {
    color: '#0f56ff',
  },
  pressed: {
    opacity: 0.72,
  },
});
