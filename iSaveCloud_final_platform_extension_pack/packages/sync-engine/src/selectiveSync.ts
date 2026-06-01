export type SelectiveSyncRule = { pattern:string; enabled:boolean };
export function shouldSync(path:string, rules:SelectiveSyncRule[]) {
  if (!rules.length) return true;
  const matchingRule = rules.find(rule => path.includes(rule.pattern));
  return matchingRule ? matchingRule.enabled : true;
}
