const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const path = require('path');
dotenv.config();
dotenv.config({
  path: path.resolve(__dirname, '../.env'),
  override: !['production', 'test'].includes(process.env.NODE_ENV),
});
dotenv.config({
  path: path.resolve(__dirname, '../../../.env'),
  override: false,
});
const healthRoutes = require('./routes/health');
const {errorBoundary, notFound, requestId, sanitizeServerErrors} = require('./middleware/error-boundary');
const {structuredLog} = require('./middleware/structured-log');
const {requireContentLengthWithin} = require('./security/upload-limits');
const dbRoutes = require('./routes/db');
const adminRoutes = require('./routes/admin');
const {createAdminWorkspaceRouter} = require('./routes/admin-workspace');
const {createUserAutomationsRouter} = require('./routes/user-automations');
const {createUserWorkflowsRouter} = require('./routes/user-workflows');
const {createUserAuthorizationsRouter} = require('./routes/user-authorizations');
const {createUserHistoryRouter} = require('./routes/user-history');
const {createUserIntegrationsRouter} = require('./routes/user-integrations');
const {createUserSettingsRouter} = require('./routes/user-settings');
const {createUserDashboardRouter} = require('./routes/user-dashboard');
const {createUserAutomationEngineRouter} = require('./routes/user-automation-engine');
const staffRoutes = require('./routes/staff');
const {createOperationsRouter, operationalPolicy} = require('./routes/operations');
const {createTopbarRouter} = require('./routes/operations-topbar');
const authRoutes = require('./routes/auth');
const mfaRoutes = require('./routes/mfa');
const passkeyRoutes = require('./routes/passkeys');
const trustedDeviceRoutes = require('./routes/trusted-devices');
const pushMfaRoutes = require('./routes/push-mfa');
const meRoutes = require('./routes/me');
const deviceRoutes = require('./routes/devices');
const onboardingRoutes = require('./routes/onboarding');
const dashboardRoutes = require('./routes/dashboard');
const recoveryRoutes = require('./routes/recovery.routes');
const policeReportRoutes = require('./routes/police-report.routes');
const backupUpgradeRoutes = require('./routes/backup-upgrade');
const backupObjectRoutes = require('./routes/backup-objects');
const backupRoutes = require('./routes/backups');
const secureSharingRoutes = require('./routes/secure-sharing');
const secureFilesRoutes = require('./routes/secure-files');
const clientTelemetryRoutes = require('./routes/client-telemetry');
const billingRoutes = require('./routes/billing');
const ocrRoutes = require('./routes/ocr');
const registrationUploadRoutes = require('./routes/registration-uploads');
const ownershipDocumentRoutes = require('./routes/ownership-documents');
const mobileModulesRoutes = require('./routes/mobile-modules');
const parityRoutes = require('./routes/parity');
const runtimeInfoRoutes = require('./routes/runtime-info');
const {eventsRouter} = require('./routes/events');
const formatProtectionRoutes = require('./routes/format-protection');
const {createR6} = require('./r6/router.cjs');
const {createR7, createStepUpResolver} = require('./r7/router.cjs');
const r7Trust = require('./r7/trust.cjs');
const r7Checkpoints = require('./r7/checkpoints.cjs');
const {loadKmsKey} = require('./r7/kms.cjs');
const {r6ConfigProblems} = require('./r6/config.cjs');
const {createOwnershipDisputeStaffRouter} = require('./routes/ownership-disputes-staff');
const {createOwnershipReviewStaffRouter} = require('./routes/ownership-reviews-staff');
const {requireStaff: staffRequireStaff} = require('./routes/staff');
const {appendAudit: r7AppendAudit} = require('./r7/audit.cjs');
const {requireAdmin: r7RequireAdmin} = require('./routes/admin');
const {getCurrentDeviceId: r7CurrentDevice} = require('./lib/same-device');
const {requireAuth: r6RequireAuth} = require('./middleware/auth');
const {requireRecentAuthentication: r6RecentAuth} = require('./lib/recent-auth');
const {recordSecurityEvent: r6RecordSecurityEvent} = require('./lib/security-audit');
const secureCommandRoutes = require('./routes/secure-commands');
deviceRoutes.stack.unshift(...secureCommandRoutes.stack);
const productionReadinessRoutes = require('./routes/production-readiness');
deviceRoutes.stack.unshift(...productionReadinessRoutes.stack);
const registrationLocationRoutes = require('./routes/registration-locations');
deviceRoutes.stack.unshift(...registrationLocationRoutes.stack);
const {serveSecureFileContent, serveSecureFilePreview} = secureFilesRoutes;
const {createRevenueCatWebhookRouter} = require('./routes/revenuecat-webhook');
const {initializeDatabase} = require('./db');
const {createCookieSessionMiddleware} = require('./middleware/cookie-session');
const {enforceActiveTrialForWrites} = require('./lib/trial-access');

function buildAllowedOrigins() {
  const configured = String(process.env.CORS_ALLOWED_ORIGINS || '')
    .split(',')
    .map(value => value.trim())
    .filter(Boolean);

  return new Set([
    ...configured,
    ...(process.env.NODE_ENV === 'production' ? [] : ['http://localhost:3810', 'http://127.0.0.1:3810', 'http://localhost:4100', 'http://127.0.0.1:4100']),
  ]);
}

function securityHeaders(_req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  next();
}

function createRateLimiter({
  windowMs,
  max,
  keyFn,
  match,
}) {
  if (process.env.NODE_ENV === 'production') return require('./security/shared-rate-limit').createSharedRateLimiter({pool: require('./db').pool, windowMs, max, keyFn, match});
  const buckets = new Map();
  return (req, res, next) => {
    if (typeof match === 'function' && !match(req)) {
      return next();
    }

    const key = `${keyFn(req)}:${req.path.toLowerCase().replace(/^\/api\/v1\//, '/api/').replace(/\/+$/, '')}`;
    const now = Date.now();
    const current = buckets.get(key) || {count: 0, resetAt: now + windowMs};

    if (now > current.resetAt) {
      current.count = 0;
      current.resetAt = now + windowMs;
    }

    current.count += 1;
    buckets.set(key, current);

    if (current.count > max) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((current.resetAt - now) / 1000),
      );
      res.setHeader('Retry-After', String(retryAfterSeconds));
      return res.status(429).json({error: 'Too many requests. Try again shortly.'});
    }

    return next();
  };
}

function buildApp({checkpointKey = r7Checkpoints.loadSigningKey()} = {}) {
  const app = express();
  const allowedOrigins = buildAllowedOrigins();
  const authPaths = new Set([
    '/api/auth/login',
    '/api/auth/register',
    '/api/auth/refresh',
    '/api/auth/forgot-password',
    '/api/auth/reset-password',
    '/api/auth/resend-verification',
    '/api/auth/verify-email',
    '/api/v1/auth/reauthenticate',
    '/api/v1/auth/mfa/disable',
    '/api/v1/auth/forgot-password',
    '/api/v1/auth/reset-password',
    '/api/v1/auth/resend-verification',
    '/api/v1/auth/verify-email',
    '/api/v1/auth/login',
    '/api/v1/auth/register',
    '/api/v1/auth/refresh',
    '/api/auth/mfa/enroll/start',
    '/api/auth/mfa/enroll/confirm',
    '/api/auth/mfa/verify',
    '/api/auth/mfa/recovery-codes/regenerate',
    '/api/auth/mfa/disable',
    '/api/auth/reauthenticate',
    '/api/auth/passkeys/register/options',
    '/api/auth/passkeys/register/verify',
    '/api/auth/passkeys/authenticate/options',
    '/api/auth/passkeys/authenticate/verify',
    '/api/auth/trusted-devices/register',
    '/api/auth/trusted-devices/approval/request',
    '/api/auth/push-mfa/challenge',
    '/api/v1/auth/mfa/enroll/start',
    '/api/v1/auth/mfa/enroll/confirm',
    '/api/v1/auth/mfa/verify',
    '/api/v1/auth/mfa/recovery-codes/regenerate',
    '/api/v1/auth/mfa/disable',
    '/api/v1/auth/reauthenticate',
    '/api/v1/auth/passkeys/register/options',
    '/api/v1/auth/passkeys/register/verify',
    '/api/v1/auth/passkeys/authenticate/options',
    '/api/v1/auth/passkeys/authenticate/verify',
    '/api/v1/auth/trusted-devices/register',
    '/api/v1/auth/trusted-devices/approval/request',
    '/api/v1/auth/push-mfa/challenge',
  ]);

  app.set('trust proxy', process.env.TRUST_PROXY || false);
  app.use(securityHeaders);
  app.use(requestId);
  app.use(structuredLog());
  app.use(sanitizeServerErrors());
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) {
          return callback(null, true);
        }
        if (allowedOrigins.has(origin)) {
          return callback(null, true);
        }
        return callback(new Error('CORS origin denied'));
      },
      credentials: true,
      methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'Idempotency-Key',
        'X-Push-Challenge-Token',
        'X-Session-Mode',
        'X-CSRF-Token',
      ],
    }),
  );
  // Provider webhooks authenticate with their own credential, not a user session. Mounted before the JSON parsers because the
  // route reads its own raw body (HMAC is computed over the exact bytes received), and before any router that applies requireAuth
  // at router level (e.g. billing), or the provider gets 401 and users could forge events.
  const revenueCatWebhook = createRevenueCatWebhookRouter();
  app.use('/api/v1', revenueCatWebhook);
  app.use('/api', revenueCatWebhook);

  // Base64 uploads travel inside JSON (4/3 overhead). Upload routes get their own, explicit ceiling that is consistent with
  // their decoded-size caps (registration uploads: 15 MB decoded); everything else keeps the general limit. Content-Length is
  // checked first for a fast 413, and body-parser then counts the bytes actually received (it never trusts the header).
  const captureRawBody = (req, _res, buf) => { req.rawBody = Buffer.from(buf); }; // signed device requests hash the exact received bytes
  const generalJson = express.json({limit: process.env.JSON_BODY_LIMIT || '10mb', verify: captureRawBody});
  const uploadJsonLimitBytes = Number(process.env.UPLOAD_JSON_BODY_BYTES || 21 * 1024 * 1024);
  const uploadJson = express.json({limit: uploadJsonLimitBytes});
  const uploadPath = /\/(registration-uploads|secure-files\/upload|ocr\/extract-id)\/?$/i;
  // R8.4: device photos and catalog images are base64 in JSON, capped near 7 MiB, only on those two routes and only for POST.
  const idrims = require('./idrims/integration');
  const idrimsJson = express.json({limit: idrims.UPLOAD_JSON_BYTES});
  app.use((req, res, next) => {
    if (req.method === 'POST' && idrims.UPLOAD_PATH.test(req.path)) {
      return requireContentLengthWithin(idrims.UPLOAD_JSON_BYTES + 4096)(req, res, err => (err ? next(err) : idrimsJson(req, res, next)));
    }
    if (uploadPath.test(req.path)) {
      return requireContentLengthWithin(uploadJsonLimitBytes)(req, res, err => (err ? next(err) : uploadJson(req, res, next)));
    }
    return generalJson(req, res, next);
  });

  app.use(
    createRateLimiter({
      windowMs: 60_000,
      max: Math.max(5, Number(process.env.AUTH_RATE_LIMIT_MAX || 20)),
        keyFn: req => String(req.ip || 'unknown'),
        match: req => authPaths.has(req.path.toLowerCase().replace(/\/+$/, '')),
    }),
  );

  app.use(
    createRateLimiter({
      windowMs: 60_000,
      max: Math.max(3, Number(process.env.OCR_RATE_LIMIT_MAX || 15)),
      // req.ip honours the TRUST_PROXY setting; a raw X-Forwarded-For header is client-controlled, so keying on it
      // let anyone bypass the limit (and run up the paid OCR provider) by varying the header.
      keyFn: req => String(req.ip || 'unknown'),
      match: req => req.path.includes('/ocr/extract-id'),
    }),
  );

  // Opt-in HttpOnly-cookie sessions for browser clients (Expo web): refresh token only in the cookie, CSRF-protected logout.
  app.use(['/api/auth', '/api/v1/auth'], createCookieSessionMiddleware({allowedOrigins}));

  // iSaveCloud MDM service -> platform events. HMAC service authentication (not a user session), so it sits before the session-guarded routers.
  app.use('/api/internal/mdm', require('./routes/mdm-bridge').createMdmBridgeRouter({pool: require('./db').pool}));
  const mdmNativeProxy = require('./routes/mdm-proxy').createMdmProxy({authenticate: r6RequireAuth});
  app.use('/api/mdm', mdmNativeProxy);
  app.use('/api/v1/mdm', mdmNativeProxy);

  app.use('/', healthRoutes);
  app.use('/', dbRoutes);
  // Token-authenticated object upload/download for the local backup store (inactive unless OBJECT_STORAGE_DRIVER=local). The signed link is the credential, so this sits BEFORE the session-guarded routers.
  app.use('/api/v1', backupObjectRoutes);
  app.use('/api', backupObjectRoutes);
  app.use('/api/v1', runtimeInfoRoutes);
  app.use('/api/v1', eventsRouter);
  app.use('/api', runtimeInfoRoutes);
  app.use('/api', eventsRouter);
  app.use(['/api/v1', '/api'], authRoutes);
  app.use(['/api/v1', '/api'], mfaRoutes);
  app.use(['/api/v1', '/api'], passkeyRoutes);
  app.use(['/api/v1', '/api'], trustedDeviceRoutes);
  app.use(['/api/v1', '/api'], pushMfaRoutes);
  app.use(['/api/v1', '/api'], adminRoutes);
  app.use(['/api/v1', '/api'], createAdminWorkspaceRouter());
  app.use(['/api/v1', '/api'], createUserAutomationsRouter());
  app.use(['/api/v1', '/api'], createUserWorkflowsRouter());
  app.use(['/api/v1', '/api'], createUserAuthorizationsRouter());
  app.use(['/api/v1', '/api'], createUserHistoryRouter());
  app.use(['/api/v1', '/api'], createUserIntegrationsRouter());
  app.use(['/api/v1', '/api'], createUserSettingsRouter());
  app.use(['/api/v1', '/api'], createUserDashboardRouter());
  app.use(['/api/v1', '/api'], createUserAutomationEngineRouter());
  app.use(['/api/v1', '/api'], staffRoutes);
  app.use(['/api/v1', '/api'], createTopbarRouter());
  app.use(['/api/v1', '/api'], createOperationsRouter());
  const organizationPolicy = operationalPolicy();
  const trialPolicy = enforceActiveTrialForWrites();
  app.use(['/api/v1', '/api'], organizationPolicy);
  app.use(['/api/v1', '/api'], trialPolicy);
  const commandPolicy = require('./security/command-policy').createCommandPolicy({pool: require('./db').pool, requireAuth: r6RequireAuth});
  app.use(['/api/v1', '/api'], commandPolicy);
  // Device attestation (R6): enrollment endpoints, plus signature enforcement on every device-agent endpoint. Ahead of all
  // device-agent routers so no handler runs for an unsigned request from an enrolled device.
  const dbPool = require('./db').pool;
  const r6 = createR6({
    pool: dbPool, requireAuth: r6RequireAuth, requireRecentAuthentication: r6RecentAuth, recordSecurityEvent: r6RecordSecurityEvent,
    // R7 device trust is provisioned only from verified R6 key events; the hooks are no-ops until the R7 migration is applied.
    hooks: {
      onKeyEvent: r7Trust.onKeyEvent,
      onSignedRequest: r7Trust.onSignedRequest,
      // R8.5 ownership transfer: the accepted recipient may enroll the device, and that enrollment completes the transfer atomically.
      authorizeEnrollee: (db, args) => require('./services/device-transfer').authorizeEnrollee(db, args),
      onEnrollInTransaction: (client, args) => require('./services/device-transfer').completeOnEnrollment(client, args),
      onReplay: ({deviceId}) => r7Trust.reportServerSignal(dbPool, {deviceId, signals: {agentReplay: true}, eventType: 'AGENT_REPLAY'}),
    },
  });
  app.locals.r6 = r6;
  app.use('/api/v1', r6.router);
  app.use('/api', r6.router);
  for (const mount of ['/api/v1/device-agent', '/api/device-agent', '/api/v1/mobile/location', '/api/mobile/location']) {
    app.use(mount, r6.enforceAgentSignature);
  }
  // Older reporting routes that sit outside /device-agent must not be a way around device signatures: for a device with an active R6
  // key (mode enrolled) or any device (mode required), a bare user session is no longer enough to post a position for it.
  for (const path of ['/api/v1/devices/locations', '/api/devices/locations', '/api/v1/recovery/locations', '/api/recovery/locations', '/api/v1/devices/registration-location', '/api/devices/registration-location']) {
    app.post(path, r6.enforceAgentSignature);
  }
  app.use(['/api/v1/device-agent/policies', '/api/device-agent/policies'], r6.requireSignedAgent);
  app.use(r6.errorHandler);
  // R7 zero-trust gateway: owner commands, R6-signed device queue, risk, incidents, evidence metadata, audit verification.
  const r7 = createR7({
    pool: dbPool, requireUser: r6RequireAuth, requireSignedAgent: r6.requireSignedAgent, requireDeviceAgent: r6.requireDeviceAgent, resolveStepUp: createStepUpResolver(dbPool),
    rateLimit: createRateLimiter({windowMs: 60_000, max: Math.max(10, Number(process.env.R7_RATE_LIMIT_MAX || 120)), keyFn: req => String(req.ip || 'unknown')}),
    requireStaff: r7RequireAdmin, getCurrentDeviceId: r7CurrentDevice,
    // Optional: signs periodic checkpoints of the audit chain (R7_CHECKPOINT_PRIVATE_KEY_PEM / _FILE). Without a key those endpoints answer 503.
    checkpointKey: checkpointKey,
  });
  app.use('/api/v1/r7', r7);
  app.use('/api/r7', r7);
  r7.wakeOutbox.start(); // sends the committed wake-up pushes for queued R7 commands (r7/wake-outbox.cjs)
  // Integrated Lost Mode policy: one server-side decision (same physical device, ownership, plan, proximity, step-up) for every
  // client, dispatching only through R7. Behind the trial and command policies above. Stolen reports: /recovery/stolen-reports.
  app.use(['/api/v1', '/api'], require('./lost-mode/router.cjs').createLostModeRouter({
    pool: dbPool, requireAuth: r6RequireAuth, resolveStepUp: createStepUpResolver(dbPool), requireRecentAuthentication: r6RecentAuth,
  }));
  // Smart Receipt Vault: private, malware-scanned receipt storage with owner-confirmed details (src/receipts). Behind the trial
  // policy, so an expired trial keeps read access only. A receipt is evidence; it never changes device ownership.
  app.use(['/api/v1', '/api'], require('./receipts/router').createReceiptRouter({pool: dbPool, requireAuth: r6RequireAuth, requireRecentAuthentication: r6RecentAuth}));
  // Staff review of device ownership disputes (OPEN -> REVIEW -> RESOLVED/REJECTED); an open dispute freezes R7 remote commands.
  const disputeRouter = createOwnershipDisputeStaffRouter({pool: dbPool, authenticate: r6RequireAuth, requireStaff: require('./security/operations-permissions').requirePermission(dbPool, 'security'), appendAudit: r7AppendAudit});
  app.use('/api/v1', disputeRouter);
  app.use('/api', disputeRouter);
  // Staff/admin review queue for ownership documents (the decision itself is PATCH /ownership-documents/:id/review).
  const ownershipReviewRouter = createOwnershipReviewStaffRouter({pool: dbPool, authenticate: r6RequireAuth, requireStaff: require('./security/operations-permissions').requirePermission(dbPool, 'security')});
  app.use('/api/v1', ownershipReviewRouter);
  app.use('/api', ownershipReviewRouter);
  app.use('/api/v1', formatProtectionRoutes);
  app.use('/api/v1', dbRoutes);
  app.use('/api/v1', meRoutes);
  // R8.4 IDRIMS: device images, the staff catalog and owner photos (one router, both prefixes, before the generic device routes).
  const idrimsRouter = idrims.createIdrimsRouter();
  app.use(['/api/v1', '/api'], idrimsRouter);
  app.use(['/api/v1', '/api'], require('./routes/device-transfers')); // R8.5 secure ownership transfer
  app.use(['/api/v1', '/api'], require('./routes/protection-settings')); // per-device protection settings
  app.use(['/api/v1', '/api'], require('./routes/device-protection')); // IDPCS: evidence-based protection snapshot, capabilities, events, report
  app.use(['/api/v1', '/api'], require('./routes/patps')); // PATPS: ownership state, capability evidence, evidence snapshot, revoke device access
  app.use(['/api/v1', '/api'], require('./patps/router')); // PATPS managed theft protection: Prevent Wipe / Remote Wipe (wipe is feature-flagged off)
  app.use(['/api/v1', '/api'], require('./patps-engines/routes')); // PATPS engines: SIL (authorization), REP (endpoint protection), DFE (encryption)
  app.use(['/api/v1', '/api'], require('./patps-engines/arpe-routes')); // PATPS ARPE: anti-reset protection, tamper/reset quarantine, reset recovery
  app.use('/api/v1', deviceRoutes);
  app.use('/api/v1', onboardingRoutes);
  app.use('/api/v1', dashboardRoutes);
  app.use('/api/v1', recoveryRoutes);
  app.use('/api/v1', policeReportRoutes);
  app.use('/api/v1', backupUpgradeRoutes);
  app.use('/api/v1', backupRoutes);
  app.use('/api/v1', secureSharingRoutes);
  app.use('/api/v1', secureFilesRoutes);
  app.use('/api/v1', clientTelemetryRoutes);
  app.use('/api/v1', billingRoutes);
  app.use('/api/v1', ocrRoutes);
  app.use('/api/v1', registrationUploadRoutes);
  app.use('/api/v1', ownershipDocumentRoutes);
  app.use('/api/v1', mobileModulesRoutes);
  app.use('/api/v1', parityRoutes);
  app.use('/api', dbRoutes);
  app.use('/api', formatProtectionRoutes);
  app.use('/api', deviceRoutes);
  app.use('/api', onboardingRoutes);
  app.use('/api', dashboardRoutes);
  app.use('/api', meRoutes);
  app.use('/api', recoveryRoutes);
  app.use('/api', policeReportRoutes);
  app.use('/api', backupUpgradeRoutes);
  app.use('/api', backupRoutes);
  app.use('/api', secureSharingRoutes);
  app.use('/api', secureFilesRoutes);
  app.use('/api', clientTelemetryRoutes);
  app.use('/api', billingRoutes);
  app.use('/api', ocrRoutes);
  app.use('/api', registrationUploadRoutes);
  app.use('/api', ownershipDocumentRoutes);
  app.use('/api', mobileModulesRoutes);
  app.use('/api', parityRoutes);
  app.get('/secure-files/:id/content', serveSecureFileContent);
  app.get('/secure-files/:id/preview', serveSecureFilePreview);
  app.use(notFound);
  app.use(errorBoundary());

  return app;
}

async function start() {
  require('./security/production-config').assertProductionConfig();
  // Production must have dedicated device-identifier keys; refuse to start on the silent JWT_SECRET fallback.
  require('./lib/device-identifiers').assertIdentifierKeysConfigured();
  try {
    await initializeDatabase();
  } catch (error) {
    if (process.env.NODE_ENV === 'production') throw new Error('Database initialization failed; production startup refused');
    console.warn(`Database initialization skipped: ${error.message || error}`);
  }

  if (process.env.NODE_ENV === 'production') {
    await require('./security/shared-rate-limit').ensureRateLimitSchema(require('./db').pool);
    await require('./lib/schema-once').ensureOnce('production-operations-v1', async client => {
      await client.query(require('./lib/operations-schema').schemaSql);
      await client.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS operations_permissions JSONB NOT NULL DEFAULT '[]'::jsonb");
    });
    require('./lib/password-recovery').deliveryConfig();
    const purgeRates = setInterval(() => require('./db').pool.query("DELETE FROM api_rate_limits WHERE window_start < NOW()-INTERVAL '1 day'").catch(() => {}), 3600000);
    purgeRates.unref();
  }
  // KMS key (preferred) or software key signs audit checkpoints; none configured => the checkpoint endpoints answer 503.
  const checkpointKey = (await loadKmsKey()) || r7Checkpoints.loadSigningKey();
  const app = buildApp({checkpointKey});
  app.locals.r6.startMaintenance();
  require('./routes/device-transfers').startNotificationDelivery(); // R8.5 durable transfer notifications
  // Location history retention (opt-in): once a day, delete device positions older than LOCATION_RETENTION_DAYS, except those inside an
  // open recovery case (evidence). Nothing is deleted unless this variable is set; the policy text itself needs legal review.
  if (process.env.LOCATION_RETENTION_DAYS) {
    const days = Number(process.env.LOCATION_RETENTION_DAYS);
    const purge = () => require('./services/location-records').purgeExpiredLocations(require('./db').pool, {days})
      .then(count => { if (count) console.log(`[locations] retention removed ${count} position(s) older than ${days} days`); })
      .catch(error => console.warn(`[locations] retention purge failed: ${error.message}`));
    setInterval(purge, 24 * 60 * 60 * 1000).unref();
    setTimeout(purge, 60_000).unref();
  }
  if (process.env.IDRIMS_ORPHAN_RETENTION_DAYS) {
    const days = Number(process.env.IDRIMS_ORPHAN_RETENTION_DAYS);
    const sweep = async () => {
      const pool = require('./db').pool;
      const removedCatalog = await require('./idrims/router').purgeOrphanedCatalogMedia(pool, {days});
      const removedPhotos = await require('./idrims/photo-policy').reconcileOwnershipPhotos(pool);
      if (removedCatalog || removedPhotos) console.log(`[idrims] retention removed ${removedCatalog} replaced catalog image(s) and ${removedPhotos} orphaned photo(s)`);
    };
    const run = () => sweep().catch(error => console.warn(`[idrims] retention sweep failed: ${error.message}`));
    setInterval(run, 24 * 60 * 60 * 1000).unref();
    setTimeout(run, 90_000).unref();
  }
  if (process.env.R7_CHECKPOINT_INTERVAL_MINUTES) r7Checkpoints.startCheckpointSchedule(require('./db').pool, checkpointKey, {intervalMinutes: Number(process.env.R7_CHECKPOINT_INTERVAL_MINUTES)});
  const r6Problems = r6ConfigProblems();
  for (const problem of r6Problems) console.warn(`[r6] configuration: ${problem}`);
  if (r6Problems.length && process.env.R6_STRICT_BOOT === 'true') throw new Error('R6 configuration is incomplete (R6_STRICT_BOOT=true)');
  if (process.env.NODE_ENV !== 'test') { const upgrade = require('./routes/backup-upgrade'); require('./services/backup-schedule').startScheduler({signedCommand: upgrade.signedCommand, ensureCommandSchema: upgrade.ensureCommandSchema}); }
  const port = Number(process.env.PORT) || 4111;
  app.listen(port, () => console.log(`API listening on port ${port}`));
  const {deliveryConfig, deliverPending} = require('./lib/password-recovery');
  try {
    deliveryConfig();
    await authRoutes.passwordRecovery.ensureSchema();
    let sending = false;
    const timer = setInterval(async () => {
      if (sending) return;
      sending = true;
      try { await deliverPending(require('./db').pool); }
      catch { console.error('Password recovery delivery worker failed; check configuration and database health.'); }
      finally { sending = false; }
    }, 5000);
    timer.unref();
  } catch {
    console.warn('Password recovery email delivery is unavailable; configure PUBLIC_WEB_URL, RESEND_API_KEY, PASSWORD_RESET_FROM and PASSWORD_RESET_OUTBOX_KEY.');
  }
  try { require('./patps-engines/arpe-phase4').startPhase4Worker(require('./db').pool); } catch { console.warn('ARPE phase 4 worker not started.'); }
  if (process.env.RECEIPT_WORKER_ENABLED !== 'false') {
    try { require('./receipts/worker').startReceiptWorker(require('./db').pool); } catch { console.warn('Receipt worker not started.'); }
  }
  return app;
}

if (require.main === module) {
  start().catch(error => {
    console.error('Failed to start API server', error);
    process.exit(1);
  });
}

module.exports = { buildApp, start };
