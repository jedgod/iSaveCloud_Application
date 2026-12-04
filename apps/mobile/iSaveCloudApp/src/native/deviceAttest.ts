import {NativeModules, Platform} from 'react-native';

/** Bridge to the iOS App Attest module (ios-r6/IsaveDeviceAttest.swift). Android never touches this. */
type NativeAttest = {
  isSupported(): Promise<boolean>;
  generateKey(): Promise<string>;
  attestKey(keyId: string, challenge: string): Promise<string>;
  generateAssertion(keyId: string, message: string): Promise<string>;
};

const native = NativeModules.IsaveDeviceAttest as NativeAttest | undefined;

function required(): NativeAttest {
  if (Platform.OS !== 'ios') throw new Error('App Attest is only available on iOS.');
  if (!native) throw new Error('App Attest needs a development or release build that includes the IsaveDeviceAttest module.');
  return native;
}

export const deviceAttest = {
  isSupported: async () => (Platform.OS === 'ios' && native ? native.isSupported() : false),
  generateKey: () => required().generateKey(),
  attestKey: (keyId: string, challenge: string) => required().attestKey(keyId, challenge),
  generateAssertion: (keyId: string, message: string) => required().generateAssertion(keyId, message),
};
