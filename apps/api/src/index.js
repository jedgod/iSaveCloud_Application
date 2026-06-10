const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const path = require('path');

dotenv.config();
dotenv.config({ path: path.resolve(__dirname, '../.env'), override: process.env.NODE_ENV !== 'production' });
dotenv.config({ path: path.resolve(__dirname, '../../../.env'), override: false });

const healthRoutes = require('./routes/health');
const dbRoutes = require('./routes/db');
const authRoutes = require('./routes/auth');
const meRoutes = require('./routes/me');
const deviceRoutes = require('./routes/devices');
const recoveryRoutes = require('./routes/recovery.routes');
const policeReportRoutes = require('./routes/police-report.routes');
const backupRoutes = require('./routes/backups');
const secureSharingRoutes = require('./routes/secure-sharing');
const secureFilesRoutes = require('./routes/secure-files');
const clientTelemetryRoutes = require('./routes/client-telemetry');
const billingRoutes = require('./routes/billing');
const ocrRoutes = require('./routes/ocr');
const registrationUploadRoutes = require('./routes/registration-uploads');
const { serveSecureFileContent } = secureFilesRoutes;
const { serveSecureFilePreview } = secureFilesRoutes;
const { initializeDatabase, pool } = require('./db');
const { enforceActiveTrialForWrites } = require('./lib/trial-access');

async function start() {
  try {
    await initializeDatabase();
  } catch (error) {
    console.warn(`Database initialization skipped: ${error.message || error}`);
  }

  const app = express();
  const port = Number(process.env.PORT) || 4000;

  app.use(cors());
  app.use(express.json({ limit: '15mb' }));

  app.use('/', healthRoutes);
  app.use('/', dbRoutes);
  app.use('/api', enforceActiveTrialForWrites());
  app.use('/api', deviceRoutes);
  app.use('/api', authRoutes);
  app.use('/api', meRoutes);
  app.use('/api', recoveryRoutes);
  app.use('/api', policeReportRoutes);
  app.use('/api', backupRoutes);
  app.use('/api', secureSharingRoutes);
  app.use('/api', secureFilesRoutes);
  app.use('/api', clientTelemetryRoutes);
  app.use('/api', billingRoutes);
  app.use('/api', ocrRoutes);
  app.use('/api', registrationUploadRoutes);
  app.get('/secure-files/:id/content', serveSecureFileContent);
  app.get('/secure-files/:id/preview', serveSecureFilePreview);
  app.use('/api/v1', enforceActiveTrialForWrites());
  app.use('/api/v1', dbRoutes);
  app.use('/api/v1', authRoutes);
  app.use('/api/v1', meRoutes);
  app.use('/api/v1', deviceRoutes);
  app.use('/api/v1', recoveryRoutes);
  app.use('/api/v1', policeReportRoutes);
  app.use('/api/v1', backupRoutes);
  app.use('/api/v1', secureSharingRoutes);
  app.use('/api/v1', secureFilesRoutes);
  app.use('/api/v1', clientTelemetryRoutes);
  app.use('/api/v1', billingRoutes);
  app.use('/api/v1', ocrRoutes);
  app.use('/api/v1', registrationUploadRoutes);

  app.listen(port, () => {
    console.log(`API listening on port ${port}`);
  });
}

start().catch(error => {
  console.error('Failed to start API server', error);
  process.exit(1);
});
