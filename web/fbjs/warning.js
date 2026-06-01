module.exports = function warning(condition, format) {
  if (condition) {
    return;
  }

  const args = Array.prototype.slice.call(arguments, 2);
  let index = 0;
  const message = String(format || 'Warning')
    .replace(/%s/g, () => String(args[index++]));

  if (typeof console !== 'undefined' && typeof console.warn === 'function') {
    console.warn(message);
  }
};
