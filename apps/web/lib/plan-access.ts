export enum Plan {
  FREE = 'free',
  BASIC = 'basic',
  PRO = 'pro',
  ENTERPRISE = 'enterprise',
}

function normalizePlan(plan: string): Plan {
  const normalized = String(plan || '').toLowerCase();
  if (normalized === 'enterprise') {
    return Plan.ENTERPRISE;
  }
  if (normalized === 'pro' || normalized === 'professional') {
    return Plan.PRO;
  }
  if (normalized === 'basic' || normalized === 'personal') {
    return Plan.BASIC;
  }
  return Plan.FREE;
}

export function canAccessTrial(plan: string): boolean {
  return [Plan.FREE, Plan.BASIC, Plan.PRO, Plan.ENTERPRISE].includes(
    normalizePlan(plan),
  );
}

export function canAccessPersonal(plan: string): boolean {
  return [Plan.BASIC, Plan.PRO, Plan.ENTERPRISE].includes(normalizePlan(plan));
}

export function canAccessPro(plan: string): boolean {
  return [Plan.PRO, Plan.ENTERPRISE].includes(normalizePlan(plan));
}

export function canAccessEnterprise(plan: string): boolean {
  return normalizePlan(plan) === Plan.ENTERPRISE;
}
