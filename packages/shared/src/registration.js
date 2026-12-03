const {z} = require('zod');

// Single source of truth for account registration. The mobile app and the web
// app render these fields, validate with this schema and submit this payload,
// so both always produce the same account profile.

const MINIMUM_ACCOUNT_AGE = 18;
const REGISTRATION_VERSION = '2026-08';

// Date() rolls 2000-02-31 over to March 2, so require the round trip to match.
function isRealDate(value) {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isAtLeastMinimumAge(value) {
  const dob = new Date(`${value}T00:00:00Z`);
  const cutoff = new Date();
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - MINIMUM_ACCOUNT_AGE);
  return dob <= cutoff;
}

const strongPassword = z
  .string()
  .min(12, 'Use at least 12 characters.')
  .max(128, 'Use no more than 128 characters.')
  .regex(/[A-Z]/, 'Add at least one uppercase letter.')
  .regex(/[a-z]/, 'Add at least one lowercase letter.')
  .regex(/[0-9]/, 'Add at least one number.')
  .regex(/[^A-Za-z0-9]/, 'Add at least one special character.');

const requiredText = message => z.string().trim().min(1, message);
const optionalText = z.string().trim().optional();

const createAccountSchema = z
  .object({
    firstName: requiredText('Enter your first name.'),
    middleName: optionalText,
    lastName: requiredText('Enter your last name.'),
    displayName: optionalText,
    // Age is checked on the field itself so the error appears on the step that
    // holds the date of birth, not only after the object-level refinements run.
    dateOfBirth: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.')
      .refine(isRealDate, 'Enter a real date of birth.')
      .refine(isAtLeastMinimumAge, `You must be ${MINIMUM_ACCOUNT_AGE} or older to create an account.`),
    gender: z.string().trim().refine(value => value === 'Male' || value === 'Female', 'Select Male or Female.'),
    country: requiredText('Enter your country.'),
    stateProvince: requiredText('Enter your state or province.'),
    city: requiredText('Enter your city.'),
    preferredLanguage: requiredText('Enter your preferred language.'),
    timeZone: requiredText('Enter your time zone.'),
    email: z.string().trim().email('Enter a valid email address.'),
    confirmEmail: z.string().trim().email('Confirm your email address.'),
    countryCode: z.string().trim().regex(/^\+\d{1,4}$/, 'Use a country code such as +1.'),
    mobileNumber: z.string().trim().regex(/^\d{7,15}$/, 'Enter 7 to 15 digits.'),
    confirmMobileNumber: z.string().trim(),
    secondaryEmail: z.union([z.literal(''), z.string().trim().email('Enter a valid secondary email.')]).optional(),
    secondaryPhone: optionalText,
    username: optionalText,
    password: strongPassword,
    confirmPassword: z.string(),
    acceptTerms: z.boolean().refine(Boolean, {message: 'Accept the terms to continue.'}),
    acceptPrivacy: z.boolean().refine(Boolean, {message: 'Accept the privacy policy to continue.'}),
    acceptRecoveryLimitations: z.boolean().refine(Boolean, {message: 'Accept the recovery limitations.'}),
    consentEncryptedStorage: z.boolean().refine(Boolean, {message: 'Consent to encrypted storage.'}),
    productUpdates: z.boolean(),
  })
  .refine(data => data.email.toLowerCase() === data.confirmEmail.toLowerCase(), {
    path: ['confirmEmail'],
    message: 'Email addresses do not match.',
  })
  .refine(data => data.mobileNumber === data.confirmMobileNumber, {
    path: ['confirmMobileNumber'],
    message: 'Mobile numbers do not match.',
  })
  .refine(data => data.password === data.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match.',
  });

const registrationDefaultValues = {
  firstName: '', middleName: '', lastName: '', displayName: '', dateOfBirth: '', gender: '',
  country: '', stateProvince: '', city: '', preferredLanguage: '', timeZone: '',
  email: '', confirmEmail: '', countryCode: '', mobileNumber: '', confirmMobileNumber: '',
  secondaryEmail: '', secondaryPhone: '', username: '', password: '', confirmPassword: '',
  acceptTerms: false, acceptPrivacy: false, acceptRecoveryLimitations: false,
  consentEncryptedStorage: false, productUpdates: false,
};

// Step 1 (identity) and step 2 (contact). `input` is a platform-neutral keyboard
// hint: 'email' | 'phone' | 'date'.
const registrationFieldGroups = {
  identity: [
    {name: 'firstName', label: 'First Name *', placeholder: 'Enter your first name'},
    {name: 'middleName', label: 'Middle Name', placeholder: 'Optional'},
    {name: 'lastName', label: 'Last Name *', placeholder: 'Enter your last name'},
    {name: 'displayName', label: 'Preferred Display Name', placeholder: 'Optional'},
    {name: 'dateOfBirth', label: 'Date of Birth *', placeholder: 'YYYY-MM-DD', input: 'date'},
    {name: 'gender', label: 'Gender *', placeholder: 'Select Male or Female'},
    {name: 'country', label: 'Country *', placeholder: 'Enter your country'},
    {name: 'stateProvince', label: 'State / Province *', placeholder: 'Enter your state or province'},
    {name: 'city', label: 'City *', placeholder: 'Enter your city'},
    {name: 'preferredLanguage', label: 'Preferred Language *', placeholder: 'e.g. English'},
    {name: 'timeZone', label: 'Time Zone *', placeholder: 'e.g. America/New_York'},
  ],
  contact: [
    {name: 'email', label: 'Email Address *', placeholder: 'Enter your email', input: 'email'},
    {name: 'confirmEmail', label: 'Confirm Email *', placeholder: 'Re-enter your email', input: 'email'},
    {name: 'countryCode', label: 'Country Code *', placeholder: 'e.g. +1', input: 'phone'},
    {name: 'mobileNumber', label: 'Mobile Number *', placeholder: 'Digits only', input: 'phone'},
    {name: 'confirmMobileNumber', label: 'Confirm Mobile Number *', placeholder: 'Re-enter your number', input: 'phone'},
    {name: 'secondaryEmail', label: 'Secondary Email', placeholder: 'Optional', input: 'email'},
    {name: 'secondaryPhone', label: 'Secondary Phone', placeholder: 'Optional', input: 'phone'},
  ],
};

const registrationConsents = [
  {name: 'acceptTerms', label: 'I accept the Terms of Service. *'},
  {name: 'acceptPrivacy', label: 'I accept the Privacy Policy. *'},
  {name: 'acceptRecoveryLimitations', label: 'I accept the recovery limitations. *'},
  {name: 'consentEncryptedStorage', label: 'I consent to encrypted storage. *'},
];

function buildRegistrationPayload(values) {
  const {confirmEmail, confirmMobileNumber, confirmPassword, ...registration} = values;
  return {...registration, registrationVersion: REGISTRATION_VERSION};
}

module.exports = {
  MINIMUM_ACCOUNT_AGE,
  REGISTRATION_VERSION,
  createAccountSchema,
  registrationDefaultValues,
  registrationFieldGroups,
  registrationConsents,
  buildRegistrationPayload,
};
