"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.generateDeviceId = void 0;
function generateDeviceId() {
    const serial = Math.floor(100000 + Math.random() * 900000);
    const year = new Date().getFullYear().toString().slice(-2);
    return `ISC-D-${serial}-${year}`;
}
exports.generateDeviceId = generateDeviceId;
//# sourceMappingURL=deviceId.js.map