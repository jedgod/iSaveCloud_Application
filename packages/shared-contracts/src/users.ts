export type RegistrationProfile = {
  firstName: string;
  middleName: string | null;
  lastName: string;
  displayName: string | null;
  dateOfBirth: string | null;
  country: string | null;
  stateOrProvince: string | null;
  city: string | null;
  preferredLanguage: string | null;
  timeZone: string | null;
  mobileNumber: string | null;
  secondaryEmail: string | null;
  avatarUrl: string | null;
  emailVerified: boolean;
  phoneVerified: boolean;
};

export type UpdateRegistrationProfileInput = Partial<
  Pick<
    RegistrationProfile,
    | 'firstName'
    | 'middleName'
    | 'lastName'
    | 'displayName'
    | 'dateOfBirth'
    | 'country'
    | 'stateOrProvince'
    | 'city'
    | 'preferredLanguage'
    | 'timeZone'
    | 'mobileNumber'
    | 'secondaryEmail'
    | 'avatarUrl'
  >
>;