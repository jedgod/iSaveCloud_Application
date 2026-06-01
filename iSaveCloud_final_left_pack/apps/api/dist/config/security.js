import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
export function applySecurity(app) {
    const server = app.getHttpAdapter().getInstance();
    server.use(helmet());
    server.use(rateLimit({ windowMs: 60_000, max: 120, standardHeaders: true, legacyHeaders: false }));
}
//# sourceMappingURL=security.js.map