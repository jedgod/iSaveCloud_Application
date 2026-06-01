function formatMessage(format, args) {
  if (!format) {
    return 'Invariant violation';
  }

  let index = 0;
  return String(format).replace(/%s/g, () => String(args[index++]));
}

module.exports = function invariant(condition, format) {
  if (condition) {
    return;
  }

  const args = Array.prototype.slice.call(arguments, 2);
  throw new Error(formatMessage(format, args));
};
