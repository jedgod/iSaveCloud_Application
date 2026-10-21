import type {z} from 'zod';

export declare const MINIMUM_ACCOUNT_AGE: number;
export declare const REGISTRATION_VERSION: string;

export interface CreateAccountFormValues {
  firstName: string;
  middleName?: string | undefined;
  lastName: string;
  displayName?: string | undefined;
  dateOfBirth: string;
  gender?: string | undefined;
  country: string;
  stateProvince: string;
  city: string;
  preferredLanguage: string;
  timeZone: string;
  email: string;
  confirmEmail: string;
  countryCode: string;
  mobileNumber: string;
  confirmMobileNumber: string;
  secondaryEmail?: string | undefined;
  secondaryPhone?: string | undefined;
  username?: string | undefined;
  password: string;
  confirmPassword: string;
  acceptTerms: boolean;
  acceptPrivacy: boolean;
  acceptRecoveryLimitations: boolean;
  consentEncryptedStorage: boolean;
  productUpdates: boolean;
}

export type RegistrationConsentName =
  | 'acceptTerms'
  | 'acceptPrivacy'
  | 'acceptRecoveryLimitations'
  | 'consentEncryptedStorage';

export type RegistrationTextFieldName = Exclude<
  keyof CreateAccountFormValues,
  RegistrationConsentName | 'productUpdates'
>;

export interface RegistrationField {
  name: RegistrationTextFieldName;
  label: string;
  placeholder: string;
  input?: 'email' | 'phone' | 'date';
}

export declare const createAccountSchema: z.ZodType<CreateAccountFormValues, CreateAccountFormValues>;
export declare const registrationDefaultValues: CreateAccountFormValues;
export declare const registrationFieldGroups: {identity: RegistrationField[]; contact: RegistrationField[]};
export declare const registrationConsents: {name: RegistrationConsentName; label: string}[];
export declare function buildRegistrationPayload(
  values: CreateAccountFormValues,
): Omit<CreateAccountFormValues, 'confirmEmail' | 'confirmMobileNumber' | 'confirmPassword'> & {
  registrationVersion: string;
};
