const Plan = {
  TRIAL: 'trial',
  BASIC: 'basic',
  PRO: 'pro',
  ENTERPRISE: 'enterprise',
};

function normalizePlan(plan) {
  const value = String(plan || '').toLowerCase();
  return value || Plan.TRIAL;
}

function canAccessTrial(plan) {
  return [Plan.TRIAL, Plan.BASIC, Plan.PRO, Plan.ENTERPRISE].includes(
    normalizePlan(plan),
  );
}

function canAccessPersonal(plan) {
  return [Plan.BASIC, Plan.PRO, Plan.ENTERPRISE].includes(normalizePlan(plan));
}

function canAccessPro(plan) {
  return [Plan.PRO, Plan.ENTERPRISE].includes(normalizePlan(plan));
}

function canAccessEnterprise(plan) {
  return normalizePlan(plan) === Plan.ENTERPRISE;
}

module.exports = {
  Plan,
  canAccessTrial,
  canAccessPersonal,
  canAccessPro,
  canAccessEnterprise,
};
