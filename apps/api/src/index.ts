import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';

import {billingRouter} from './routes/billing.routes';

dotenv.config();

const app = express();

app.use(cors({origin: true, credentials: true}));
app.use(express.json());

app.use(billingRouter);

app.listen(process.env.PORT ?? 4000, () => {
  console.log(`API running on http://localhost:${process.env.PORT ?? 4000}`);
});
