import type {RuntimeInfo} from '@isavecloud/shared-contracts';
import {getApiBase} from './api';

export async function verifyMobileRuntime(): Promise<RuntimeInfo> {
  const response = await fetch(`${getApiBase()}/runtime-info`);
  if (!response.ok) throw new Error('Unable to verify the iSaveCloud API environment.');
  const runtime = (await response.json()) as RuntimeInfo;
  const expectedEnvironment = process.env.EXPO_PUBLIC_EXPECTED_ENVIRONMENT;
  const expectedContract = process.env.EXPO_PUBLIC_CONTRACT_VERSION;
  if (expectedEnvironment && runtime.environment !== expectedEnvironment) {
    throw new Error(`Wrong API environment: expected ${expectedEnvironment}, received ${runtime.environment}.`);
  }
  if (expectedContract && runtime.contractVersion !== expectedContract) {
    throw new Error(`Contract mismatch: expected ${expectedContract}, received ${runtime.contractVersion}.`);
  }
  return runtime;
}