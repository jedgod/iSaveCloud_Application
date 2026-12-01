import React, {useState} from 'react';
import {Alert} from 'react-native';

import LandingScreen from './screens/LandingScreen';
import LoginScreen from './screens/LoginScreen';
import CreateAccountScreen from './screens/CreateAccountScreen';
import VerifyAccountScreen from './screens/VerifyAccountScreen';
import ForgotPasswordScreen from './screens/ForgotPasswordScreen';
import ResetPasswordScreen from './screens/ResetPasswordScreen';
import MfaScreen from './screens/MfaScreen';
import type {MfaMethod} from './auth.service';
import type {AuthSession} from './types';
import {useI18n} from '../../i18n/I18nProvider';

type Props = {
  onAuthenticated: (session: AuthSession) => void;
};

type Step =
  | {name: 'landing'}
  | {name: 'login'}
  | {name: 'create'}
  | {name: 'verify'; email: string; verificationToken?: string}
  | {name: 'forgot'}
  | {name: 'reset'; email: string; resetToken?: string}
  | {
      name: 'mfa';
      challengeToken: string;
      expiresInSeconds: number;
      allowedMethods: MfaMethod[];
      pushChallengeId?: string;
    };

export default function AuthScreen({onAuthenticated}: Props): React.JSX.Element {
  const {t} = useI18n();
  // The landing page is the first screen a signed-out visitor sees; it leads to account creation or sign-in.
  const [step, setStep] = useState<Step>({name: 'landing'});

  switch (step.name) {
    case 'landing':
      return <LandingScreen onGetStarted={() => setStep({name: 'create'})} onSignIn={() => setStep({name: 'login'})} />;
    case 'create':
      return (
        <CreateAccountScreen
          onBack={() => setStep({name: 'login'})}
          onSignIn={() => setStep({name: 'login'})}
          onRegistered={result => setStep({name: 'verify', email: result.email, verificationToken: result.verificationToken})}
        />
      );
    case 'verify':
      return (
        <VerifyAccountScreen
          email={step.email}
          verificationToken={step.verificationToken}
          onBack={() => setStep({name: 'login'})}
          onVerified={() => {
            Alert.alert(t('m.authScreen.accountVerified'), t('m.authScreen.yourIsavecloudAccountIsReady'));
            setStep({name: 'login'});
          }}
        />
      );
    case 'forgot':
      return (
        <ForgotPasswordScreen
          onBack={() => setStep({name: 'login'})}
          onCodeSent={({email, resetToken}) => setStep({name: 'reset', email, resetToken})}
        />
      );
    case 'reset':
      return (
        <ResetPasswordScreen
          email={step.email}
          resetToken={step.resetToken}
          onBack={() => setStep({name: 'login'})}
          onReset={() => setStep({name: 'login'})}
        />
      );
    case 'mfa':
      return (
        <MfaScreen
          challengeToken={step.challengeToken}
          expiresInSeconds={step.expiresInSeconds}
          allowedMethods={step.allowedMethods}
          pushChallengeId={step.pushChallengeId}
          onBack={() => setStep({name: 'login'})}
          onVerified={onAuthenticated}
        />
      );
    default:
      return (
        <LoginScreen
          onAuthenticated={onAuthenticated}
          onMfaRequired={challenge =>
            setStep({
              name: 'mfa',
              challengeToken: challenge.challengeToken,
              expiresInSeconds: challenge.challengeExpiresInSeconds,
              allowedMethods: challenge.allowedMethods,
              pushChallengeId: challenge.pushChallengeId,
            })
          }
          onNavigateCreate={() => setStep({name: 'create'})}
          onNavigateForgot={() => setStep({name: 'forgot'})}
          onBackToWelcome={() => setStep({name: 'landing'})}
        />
      );
  }
}
