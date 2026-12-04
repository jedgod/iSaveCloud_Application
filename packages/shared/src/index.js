const APP_NAME = 'iSaveCloud';
const i18n = require('./i18n');
const registration = require('./registration');
const registrationOptions = require('./registration-options');
const registrationLocationFallbacks = require('./registration-location-fallbacks');

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }

  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const value = Math.floor(Math.log(bytes) / Math.log(1024));
  const idx = Math.min(value, units.length - 1);
  const size = bytes / Math.pow(1024, idx);

  return `${size.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

module.exports = {
  APP_NAME,
  formatBytes,
  ...i18n,
  ...registration,
  ...registrationOptions,
  ...registrationLocationFallbacks,
};
