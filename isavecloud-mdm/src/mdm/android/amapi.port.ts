import {Inject, Injectable} from '@nestjs/common';
import {SECRET_PROVIDER, SecretProvider} from '../../common/secrets/secret-provider';

/** The slice of the Android Management API this service uses. A port, so the service is testable without Google and the adapter is replaceable. */
export type AmapiDevice = {
  name: string;
  state?: string; // ACTIVE | DISABLED | DELETED | PROVISIONING | LOST | PREPARING_FOR_MIGRATION | DEACTIVATED_BY_DEVICE_FINANCE
  managementMode?: string; // DEVICE_OWNER | PROFILE_OWNER
  ownership?: string; // COMPANY_OWNED | PERSONALLY_OWNED
  policyName?: string;
  appliedPolicyName?: string;
  appliedPolicyVersion?: string;
  policyCompliant?: boolean;
  securityPosture?: {devicePosture?: string; postureDetails?: {securityRisk?: string}[]};
  nonComplianceDetails?: {settingName?: string; nonComplianceReason?: string}[];
  appliedState?: string;
  lastStatusReportTime?: string;
  lastPolicySyncTime?: string;
  enrollmentTokenData?: string;
  hardwareInfo?: {model?: string; manufacturer?: string; serialNumber?: string};
  softwareInfo?: {androidVersion?: string};
};

export type AmapiOperation = {name: string; done?: boolean; error?: {code?: number; message?: string}};
export type EnrollmentToken = {name: string; value: string; qrCode?: string; expirationTimestamp?: string};

export interface AndroidManagementPort {
  createSignupUrl(projectId: string, callbackUrl: string): Promise<{name: string; url: string}>;
  createEnterprise(projectId: string, signupUrlName: string, enterpriseToken: string, pubsubTopic?: string): Promise<{name: string}>;
  upsertPolicy(enterprise: string, policyId: string, policy: Record<string, unknown>): Promise<{name: string; version?: string}>;
  createEnrollmentToken(enterprise: string, input: {policyName: string; durationSeconds: number; oneTimeOnly: boolean; allowPersonalUsage: 'PERSONAL_USAGE_ALLOWED' | 'PERSONAL_USAGE_DISALLOWED'; additionalData: string}): Promise<EnrollmentToken>;
  getDevice(deviceName: string): Promise<AmapiDevice>;
  issueCommand(deviceName: string, command: {type: string; params?: Record<string, unknown>; duration?: string}): Promise<AmapiOperation>;
  getOperation(operationName: string): Promise<AmapiOperation>;
  deleteDevice(deviceName: string, wipeDataFlags?: string[]): Promise<void>;
}
export const AMAPI_FACTORY = Symbol('AMAPI_FACTORY');
export type AmapiFactory = (serviceAccountRef: string) => Promise<AndroidManagementPort>;

/** Google adapter. Credentials are resolved from the secret manager per service-account reference; the JSON key is never written to disk or logged. */
@Injectable()
export class GoogleAmapiFactory {
  constructor(@Inject(SECRET_PROVIDER) private readonly secrets: SecretProvider) {}

  create: AmapiFactory = async serviceAccountRef => {
    const {google} = await import('googleapis');
    const credentials = JSON.parse((await this.secrets.resolve(serviceAccountRef)).toString('utf8'));
    const auth = new google.auth.GoogleAuth({credentials, scopes: ['https://www.googleapis.com/auth/androidmanagement']});
    const api = google.androidmanagement({version: 'v1', auth});
    return {
      createSignupUrl: async (projectId, callbackUrl) => {
        const {data} = await api.signupUrls.create({projectId, callbackUrl});
        return {name: String(data.name), url: String(data.url)};
      },
      createEnterprise: async (projectId, signupUrlName, enterpriseToken, pubsubTopic) => {
        const {data} = await api.enterprises.create({projectId, signupUrlName, enterpriseToken, requestBody: pubsubTopic ? {pubsubTopic, enabledNotificationTypes: ['ENROLLMENT', 'STATUS_REPORT', 'COMMAND']} : {}});
        return {name: String(data.name)};
      },
      upsertPolicy: async (enterprise, policyId, policy) => {
        const {data} = await api.enterprises.policies.patch({name: `${enterprise}/policies/${policyId}`, requestBody: policy});
        return {name: String(data.name), version: data.version != null ? String(data.version) : undefined};
      },
      createEnrollmentToken: async (enterprise, input) => {
        const {data} = await api.enterprises.enrollmentTokens.create({
          parent: enterprise,
          requestBody: {policyName: input.policyName, duration: `${input.durationSeconds}s`, oneTimeOnly: input.oneTimeOnly, allowPersonalUsage: input.allowPersonalUsage, additionalData: input.additionalData},
        });
        return {name: String(data.name), value: String(data.value), qrCode: data.qrCode ?? undefined, expirationTimestamp: data.expirationTimestamp ?? undefined};
      },
      getDevice: async name => (await api.enterprises.devices.get({name})).data as AmapiDevice,
      issueCommand: async (name, command) => {
        const {data} = await api.enterprises.devices.issueCommand({name, requestBody: {type: command.type, duration: command.duration, ...(command.params ?? {})}});
        return {name: String(data.name), done: data.done ?? false, error: data.error ? {code: data.error.code ?? undefined, message: data.error.message ?? undefined} : undefined};
      },
      getOperation: async name => {
        const {data} = await api.enterprises.devices.operations.get({name});
        return {name: String(data.name), done: data.done ?? false, error: data.error ? {code: data.error.code ?? undefined, message: data.error.message ?? undefined} : undefined};
      },
      deleteDevice: async (name, wipeDataFlags) => {
        await api.enterprises.devices.delete({name, wipeDataFlags});
      },
    };
  };
}
