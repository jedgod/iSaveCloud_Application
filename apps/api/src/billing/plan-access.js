const PLAN_ACCESS = {
  BASIC: [
    'dashboard',
    'devices:read',
    'devices:create:1',
    'recovery-cases:read',
    'recovery-cases:create:1',
    'evidence:basic',
    'reports:basic',
    'storage:3gb',
  ],
  PERSONAL: [
    'dashboard',
    'devices:5',
    'recovery-cases:5',
    'evidence:standard',
    'reports:detailed',
    'sharing',
    'backup',
    'storage:10gb',
  ],
  PROFESSIONAL: [
    'dashboard',
    'devices:25',
    'recovery-cases:25',
    'evidence:advanced',
    'reports:advanced',
    'sharing',
    'backup',
    'audit-dashboard',
    'teams',
    'analytics',
    'api-access',
    'storage:20gb',
  ],
  ENTERPRISE: [
    '*',
    'unlimited-devices',
    'unlimited-cases',
    'agency-workspaces',
    'compliance',
    'sso',
    'webhooks',
    'storage:110gb',
  ],
};

function hasFeature(tier, feature) {
  const access = PLAN_ACCESS[tier] || [];
  return access.includes('*') || access.includes(feature);
}

module.exports = {
  PLAN_ACCESS,
  hasFeature,
};
