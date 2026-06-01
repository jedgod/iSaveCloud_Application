import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';

import { policeReportRouter } from './routes/police-report.routes';

dotenv.config();

const app = express();

app.use(cors({ origin: true, credentials: true }));
app.use(express.json());

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'iSaveCloud API' });
});

app.use(policeReportRouter);

const port = Number(process.env.PORT ?? 4000);

app.listen(port, () => {
  console.log(`API running on http://localhost:${port}`);
});
