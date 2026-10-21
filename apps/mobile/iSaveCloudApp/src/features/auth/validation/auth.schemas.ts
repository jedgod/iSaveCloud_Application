import {z} from 'zod';

const strongPassword = z
  .string()
  .min(12, 'Use at least 12 characters.')
  .max(128, 'Use no more than 128 characters.')
  .regex(/[A-Z]/, 'Add at least one uppercase letter.')
  .regex(/[a-z]/, 'Add at least one lowercase letter.')
  .regex(/[0-9]/, 'Add at least one number.')
  .regex(/[^A-Za-z0-9]/, 'Add at least one special character.');

export const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.'),
  password: z.string().min(1, 'Enter your password.'),
});

// Registration is shared with the web app so both collect and validate the same data.
export {createAccountSchema} from '@isavecloud/shared';
export type {CreateAccountFormValues} from '@isavecloud/shared';

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.'),
});

export const resetPasswordSchema = z
  .object({
    code: z.string().trim().transform(value => {
      try { return new URL(value).searchParams.get('token') || value; } catch { return value; }
    }).pipe(z.string().regex(/^[a-f0-9]{64}$/, 'Paste the reset link or its complete recovery token from your email.')),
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
export type ForgotPasswordFormValues = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordFormValues = z.infer<typeof resetPasswordSchema>;
export type MfaFormValues = z.infer<typeof mfaSchema>;
