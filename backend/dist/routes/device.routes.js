"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const device_controller_1 = require("../controllers/device.controller");
const auth_middleware_1 = require("../middleware/auth.middleware");
const router = (0, express_1.Router)();
router.use(auth_middleware_1.authMiddleware);
router.get('/', device_controller_1.listDevices);
router.post('/', device_controller_1.registerDevice);
router.patch('/:deviceId/lock', device_controller_1.lockDevice);
router.patch('/:deviceId/wipe', device_controller_1.selectiveWipeDevice);
router.patch('/:deviceId/location', device_controller_1.updateDeviceLocation);
exports.default = router;
//# sourceMappingURL=device.routes.js.map