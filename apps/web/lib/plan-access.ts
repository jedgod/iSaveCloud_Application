export enum Plan {
  TRIAL = 'trial',
  BASIC = 'basic',
  PRO = 'pro',
  ENTERPRISE = 'enterprise',
}

export function canAccessTrial(plan: string): boolean {
  return [Plan.TRIAL, Plan.BASIC, Plan.PRO, Plan.ENTERPRISE].includes(
    String(plan || '').toLowerCase() as Plan,
  );
}

export function canAccessPersonal(plan: string): boolean {
  return [Plan.BASIC, Plan.PRO, Plan.ENTERPRISE].includes(
    String(plan || '').toLowerCase() as Plan,
  );
}

export function canAccessPro(plan: string): boolean {
  return [Plan.PRO, Plan.ENTERPRISE].includes(
    String(plan || '').toLowerCase() as Plan,
  );
}

export function canAccessEnterprise(plan: string): boolean {
  return String(plan || '').toLowerCase() === Plan.ENTERPRISE;
}
