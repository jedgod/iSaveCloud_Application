const Plan = {
  FREE: 'free',
  BASIC: 'basic',
  PRO: 'pro',
  ENTERPRISE: 'enterprise',
};

function normalizePlan(plan) {
  const value = String(plan || '').toLowerCase();
  return value || Plan.FREE;
}

function canAccessTrial(plan) {
  return [Plan.FREE, Plan.BASIC, Plan.PRO, Plan.ENTERPRISE].includes(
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
