import {z} from 'zod';

const strongPassword = z
  .string()
  .min(12, 'Use at least 12 characters.')
  .regex(/[A-Z]/, 'Add at least one uppercase letter.')
  .regex(/[a-z]/, 'Add at least one lowercase letter.')
  .regex(/[0-9]/, 'Add at least one number.')
  .regex(/[^A-Za-z0-9]/, 'Add at least one special character.');

const requiredText = (message: string) => z.string().trim().min(1, message);
const optionalText = z.string().trim().optional();

export const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.'),
  password: z.string().min(1, 'Enter your password.'),
});

export const createAccountSchema = z
  .object({
    firstName: requiredText('Enter your first name.'),
    middleName: optionalText,
    lastName: requiredText('Enter your last name.'),
    displayName: optionalText,
    dateOfBirth: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.'),
    gender: optionalText,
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

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.'),
});

export const resetPasswordSchema = z
  .object({
    code: z.string().trim().min(6, 'Enter the recovery code.'),
    password: strongPassword,
    confirmPassword: z.string(),
  })
  .refine(data => data.password === data.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match.',
  });

export const mfaSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code.'),
});

export type LoginFormValues = z.infer<typeof loginSchema>;
export type CreateAccountFormValues = z.infer<typeof createAccountSchema>;
export type ForgotPasswordFormValues = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordFormValues = z.infer<typeof resetPasswordSchema>;
export type MfaFormValues = z.infer<typeof mfaSchema>;
