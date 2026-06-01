"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const cors_1 = __importDefault(require("cors"));
const helmet_1 = __importDefault(require("helmet"));
const morgan_1 = __importDefault(require("morgan"));
const dotenv_1 = require("dotenv");
const auth_routes_1 = __importDefault(require("./routes/auth.routes"));
const device_routes_1 = __importDefault(require("./routes/device.routes"));
const notification_routes_1 = __importDefault(require("./routes/notification.routes"));
(0, dotenv_1.config)();
const app = (0, express_1.default)();
const port = Number(process.env.PORT ?? 5000);
const corsOrigin = process.env.CORS_ORIGIN ?? '*';
app.use((0, helmet_1.default)());
app.use((0, cors_1.default)({ origin: corsOrigin }));
app.use(express_1.default.json({ limit: '2mb' }));
app.use((0, morgan_1.default)('dev'));
app.get('/api/health', (_req, res) => {
    res.json({ success: true, service: 'iSaveCloud backend', timestamp: new Date().toISOString() });
});
app.use('/api/auth', auth_routes_1.default);
app.use('/api/devices', device_routes_1.default);
app.use('/api/notifications', notification_routes_1.default);
app.use((_req, res) => {
    res.status(404).json({ success: false, message: 'Route not found' });
});
app.use((error, _req, res, _next) => {
    console.error(error);
    res.status(500).json({ success: false, message: 'Internal server error' });
});
app.listen(port, () => {
    console.log(`iSaveCloud backend running on port ${port}`);
});
//# sourceMappingURL=server.js.map