import React, {useEffect, useState} from 'react';
import {ActivityIndicator, AppState, StyleSheet, View} from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {I18nProvider} from './i18n/I18nProvider';
import AuthScreen from './features/auth/AuthScreen';
import {logout} from './features/auth/auth.service';
import type {AuthSession} from './features/auth/types';
import DashboardScreen from './features/dashboard/DashboardScreen';
import OnboardingFlow from './features/onboarding/OnboardingFlow';
import {getOnboardingStatus} from './features/onboarding/onboarding.service';
import type {OnboardingStatus} from './features/onboarding/onboarding.types';
import {onPushMfaApprovalTapped} from './notifications/notificationHandlers';
import {startOfflineSyncMonitor} from './offline/networkMonitor';
import {verifyMobileRuntime} from './services/runtime.service';
import {startDeviceCommandAgent} from './services/deviceCommandAgent';
import {restoreCookieSession} from './services/api';
import {BiometricUnavailableError, requireBiometric} from './security/biometric';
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
		getOnboardingStatus(session.accessToken)
			.then(status => {
				if (!cancelled) setOnboardingStatus(status);
			})
			.catch(() => {
				if (!cancelled) {
					setOnboardingStatus({
						onboardingComplete: true,
						recoveryPinCreated: false,
						biometricPreferenceSet: false,
						recoverySecretIssued: false,
					});
				}
			});

		return () => {
			cancelled = true;
		};
	}, [session?.accessToken]);

	useEffect(() => {
		tokenVault
			.load()
			.then(stored => stored ?? restoreCookieSession()) // browser reload: recover the session from the HttpOnly cookie
			.then(setSession)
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
			if (onboardingStatus?.biometricPreferenceEnabled !== true) {
				sessionGuard.reset();
				return;
			}
			requireBiometric('Unlock iSaveCloud')
				.then(() => sessionGuard.reset())
				.catch(error => {
					if (error instanceof BiometricUnavailableError) {
						sessionGuard.reset();
						return;
					}
					setSession(null);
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
		return startDeviceCommandAgent();
	}, [session?.accessToken]);

	async function authenticated(next: AuthSession) {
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
