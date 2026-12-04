import React, {useEffect, useState} from 'react';
import {ActivityIndicator, AppState, Pressable, Text, StyleSheet, View} from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {I18nProvider} from './i18n/I18nProvider';
import AuthScreen from './features/auth/AuthScreen';
import {logout} from './features/auth/auth.service';
import {clearOwnershipProofFiles} from './services/ownershipProofFiles.service';
import {clearTriggerHistory} from './features/recovery/triggerHistory.service';
import type {AuthSession} from './features/auth/types';
import DashboardScreen from './features/dashboard/DashboardScreen';
import OnboardingFlow from './features/onboarding/OnboardingFlow';
import {getOnboardingStatus} from './features/onboarding/onboarding.service';
import type {OnboardingStatus} from './features/onboarding/onboarding.types';
import {onPushMfaApprovalTapped} from './notifications/notificationHandlers';
import {startOfflineSyncMonitor} from './offline/networkMonitor';
import {verifyMobileRuntime} from './services/runtime.service';
import {startDeviceCommandAgent} from './services/deviceCommandAgent';
import {registerPushWake} from './services/backupWake';
import {startRegistrationLocationLinkHandler} from './features/devices/registrationLocation.service';
import {restoreCookieSession} from './services/api';
import {requireBiometric} from './security/biometric';
import {sessionGuard} from './security/sessionGuard';
import {tokenVault} from './security/tokenVault';

export default function App(): React.JSX.Element {
	return (
		<SafeAreaProvider>
			<I18nProvider>
				<AppContent />
			</I18nProvider>
		</SafeAreaProvider>
	);
}

function AppContent(): React.JSX.Element {
	const [session, setSession] = useState<AuthSession | null>(null);
	const [restoring, setRestoring] = useState(true);
	const [setupError, setSetupError] = useState(false);
	const [setupAttempt, setSetupAttempt] = useState(0);
	const [onboardingStatus, setOnboardingStatus] = useState<OnboardingStatus | null>(null);
	const [pendingPushApprovalChallengeId, setPendingPushApprovalChallengeId] = useState<string | null>(null);

	useEffect(() => {
		void verifyMobileRuntime().catch(error => console.error('[runtime]', error));
	}, []);

	useEffect(() => {
		return onPushMfaApprovalTapped(challengeId => setPendingPushApprovalChallengeId(challengeId));
	}, []);

	useEffect(() => {
		if (!session?.accessToken) {
			setOnboardingStatus(null);
			return;
		}

		let cancelled = false;
		setSetupError(false);
		getOnboardingStatus(session.accessToken)
			.then(status => {
				if (!cancelled) setOnboardingStatus(status);
			})
			.catch(() => { if (!cancelled) setSetupError(true); });

		return () => {
			cancelled = true;
		};
	}, [session?.accessToken, setupAttempt]);

	useEffect(() => {
		tokenVault
			.load()
			.then(stored => stored ?? restoreCookieSession()) // browser reload: recover the session from the HttpOnly cookie
			.then(setSession)
			.catch(() => setSession(null)) // secure-store or cookie failure: show sign-in rather than hang or reject unhandled
			.finally(() => setRestoring(false));
	}, []);

	useEffect(() => {
		const sub = AppState.addEventListener('change', state => {
			if (state !== 'active') {
				return;
			}
			if (!sessionGuard.isLocked() || !session) {
				sessionGuard.markActivity();
				return;
			}
			if (!onboardingStatus) {
                setSession(null);
                void logout().catch(() => tokenVault.clear());
                return;
            }
			if (onboardingStatus.biometricPreferenceEnabled !== true) {
				sessionGuard.reset();
				return;
			}
			requireBiometric('Unlock iSaveCloud')
				.then(() => sessionGuard.reset())
				.catch(() => {
                    // Hardware unavailability requires account authentication; it never clears the lock.
                    setSession(null);
                    void logout().catch(() => tokenVault.clear());
                });
		});
		return () => sub.remove();
	}, [onboardingStatus?.biometricPreferenceEnabled, session]);

	useEffect(() => {
		if (!session?.accessToken) {
			return;
		}

		const stop = startOfflineSyncMonitor({
			getToken: async () => session.accessToken,
			getUserId: () => session.userId || session.user.id,
			intervalMs: 30_000,
			maxJobsPerFlush: 30,
		});

		return () => {
			stop();
		};
	}, [session?.accessToken]);

	// Pull and run the commands queued for this phone (scan, lost mode on/off) while the user is signed in.
	useEffect(() => {
		if (!session?.accessToken) {
			return;
		}
		const stopCommands = startDeviceCommandAgent();
		void registerPushWake(); // lets the desktop and the schedule wake this phone when iSaveCloud is closed
		// R8.3: the QR on the web registration page opens the app to record this phone's own registration location (with consent).
		const stopLink = startRegistrationLocationLinkHandler();
		return () => {
			stopLink();
			if (typeof stopCommands === 'function') stopCommands();
		};
	}, [session?.accessToken]);

	async function authenticated(next: AuthSession) {
		clearOwnershipProofFiles(); // anything left from a previous account (e.g. the app was killed before sign-out) is removed before this one starts
		clearTriggerHistory();
		await tokenVault.save(next);
		sessionGuard.reset();
		setSession(next);
	}

	async function signOut() {
		await logout();
		setSession(null);
	}

	if (restoring) {
		return (
			<View style={styles.loading}>
				<ActivityIndicator color="#2563ff" />
			</View>
		);
	}

	if (session && setupError) return (
        <View style={styles.loading}>
          <Text>Unable to verify account setup. Retry to continue securely.</Text>
          <Pressable accessibilityRole="button" onPress={() => setSetupAttempt(n => n + 1)}><Text>Retry setup check</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={() => void signOut()}><Text>Sign out</Text></Pressable>
        </View>
    );
	return (
		<View style={styles.safeArea}>
			{session && !onboardingStatus ? (
				<View style={styles.loading}>
					<ActivityIndicator color="#2563ff" />
				</View>
			) : session && onboardingStatus && onboardingStatus.onboardingComplete === false ? (
				<OnboardingFlow
					token={session.accessToken}
					initialStatus={onboardingStatus}
					onComplete={() => setOnboardingStatus(current => current ? {...current, onboardingComplete: true} : current)}
				/>
			) : session ? (
				<DashboardScreen
					session={session}
					onSignOut={() => void signOut()}
					pendingPushApprovalChallengeId={pendingPushApprovalChallengeId}
					onConsumePendingPushApproval={() => setPendingPushApprovalChallengeId(null)}
				/>
			) : (
				<AuthScreen onAuthenticated={next => void authenticated(next)} />
			)}
		</View>
	);
}

const styles = StyleSheet.create({
	loading: {alignItems: 'center', flex: 1, justifyContent: 'center'},
	safeArea: {backgroundColor: '#eef4ff', flex: 1},
});
