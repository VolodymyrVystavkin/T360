export const authTitles = {
  login: 'Sign in',
  register: 'Create your account',
  'forgot-password': 'Reset your password',
  'reset-password': 'Choose a new password',
  'verify-email': 'Verify your email',
};

export type AuthMode = keyof typeof authTitles;
