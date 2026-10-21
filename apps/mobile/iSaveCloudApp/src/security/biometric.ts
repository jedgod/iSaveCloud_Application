import * as LocalAuthentication from 'expo-local-authentication';

export class BiometricUnavailableError extends Error {
  constructor() {
    super('Biometric authentication is unavailable on this device.');
    this.name = 'BiometricUnavailableError';
  }
}

export async function requireBiometric(reason:string){const [hardware,enrolled]=await Promise.all([LocalAuthentication.hasHardwareAsync(),LocalAuthentication.isEnrolledAsync()]);if(!hardware||!enrolled)throw new BiometricUnavailableError();const result=await LocalAuthentication.authenticateAsync({disableDeviceFallback:false,promptMessage:reason});if(!result.success)throw new Error('Identity confirmation was not completed.')}
