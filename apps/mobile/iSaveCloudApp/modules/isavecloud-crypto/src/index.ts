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
  encryptFile: async () => unsupportedOnWeb(),
  decryptFile: async () => unsupportedOnWeb(),
};

const moduleInstance: NativeCryptoModule =
  Platform.OS === 'web'
    ? webFallback
    : requireNativeModule<NativeCryptoModule>('ISaveCloudCrypto');

export default moduleInstance;
