function maskIdentifier(value) {
  const normalized = String(value || '').trim();
  if (!normalized) return null;
  if (normalized.length <= 4) return '****';
  return `${'*'.repeat(Math.max(4, normalized.length - 4))}${normalized.slice(-4)}`;
}

module.exports = {maskIdentifier};