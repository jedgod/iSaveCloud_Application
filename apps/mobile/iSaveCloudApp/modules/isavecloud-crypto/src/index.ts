import {requireNativeModule} from 'expo-modules-core';
import {Platform} from 'react-native';

export type EncryptResult = {
  outputUri: string;
  plaintextSha256: string;
  encryptedSha256: string;
  plaintextBytes: number;
  encryptedBytes: number;
  noncePrefixBase64: string;
  chunkSize: number;
  format: 'ISCENC01';
};

export type DecryptResult = {
  outputUri: string;
  plaintextSha256: string;
  encryptedSha256: string;
  plaintextBytes: number;
  encryptedBytes: number;
  format: 'ISCENC01';
};

type NativeCryptoModule = {
  encryptText(plaintext: string, keyBase64: string): Promise<string>;
  decryptText(ciphertextBase64: string, keyBase64: string): Promise<string>;
  encryptFile(
    sourceUri: string,
    destinationUri: string,
    keyBase64: string,
    chunkSize: number,
  ): Promise<EncryptResult>;
  decryptFile(
    sourceUri: string,
    destinationUri: string,
    keyBase64: string,
  ): Promise<DecryptResult>;
};

function unsupportedOnWeb(): never {
  throw new Error('ISaveCloudCrypto native module is not available on web. Use mobile device runtime for encryption operations.');
}

const webFallback: NativeCryptoModule = {
  encryptText: async () => unsupportedOnWeb(),
  decryptText: async () => unsupportedOnWeb(),
  encryptFile: async () => unsupportedOnWeb(),
  decryptFile: async () => unsupportedOnWeb(),
};

function unavailableInExpoGo(): never {
  throw new Error('Encrypted backup needs the iSaveCloud development build; the ISaveCloudCrypto native module is not available in Expo Go.');
}

const expoGoFallback: NativeCryptoModule = {
  encryptText: async () => unavailableInExpoGo(),
  decryptText: async () => unavailableInExpoGo(),
  encryptFile: async () => unavailableInExpoGo(),
  decryptFile: async () => unavailableInExpoGo(),
};

function loadNativeModule(): NativeCryptoModule {
  if (Platform.OS === 'web') return webFallback;
  try {
    return requireNativeModule<NativeCryptoModule>('ISaveCloudCrypto');
  } catch {
    // Expo Go cannot contain custom native modules; fail on use, not at startup.
    return expoGoFallback;
  }
}

const moduleInstance: NativeCryptoModule = loadNativeModule();

export default moduleInstance;
