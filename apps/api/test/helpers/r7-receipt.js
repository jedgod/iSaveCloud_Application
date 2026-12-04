'use strict';
const crypto = require('crypto');
/** The Android agent's receipt hash (DeviceCommandDispatcher.receiptHash): SHA-256 over a fixed description of the command and outcome. */
const receiptHash = (commandId, outcome, resultCode = null) =>
  crypto.createHash('sha256').update(`isavecloud-receipt-v1|${commandId}|${outcome}|${resultCode || ''}`).digest('hex');
module.exports = {receiptHash};
