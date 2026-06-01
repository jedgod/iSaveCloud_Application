export const ROUTES = {
  ROOT: 'Root',
  AUTH: 'Auth',
  HOME: 'Home',
  DASHBOARD: 'Dashboard',
  REGISTER_DEVICE: 'RegisterDevice',
} as const;

export type AppRoute = (typeof ROUTES)[keyof typeof ROUTES];
