import { Router } from 'express';
import crypto from 'crypto';
import { pool } from '../db/pool';
import { DEFAULT_BILLING_PLANS, PAID_PLAN_BENEFITS } from '../services/billing-catalog';
import { formatRegionalPrice, getPricingRegion } from '../services/geo-pricing.service';
import { revenueCatService } from '../services/revenuecat.service';

export const billingRouter = Router();

function getUserId(req: any) {
  return String(req.headers['x-user-id'] || req.query.userId || 'local-user');
}

billingRouter.get('/context', async (req, res, next) => {
  try {
    const userId = getUserId(req);
    const region = getPricingRegion(req);
    const plans = await loadPlans();
    const subscription = await loadSubscription(userId);
    const invoices = await loadInvoices(userId);
    const packs = await loadPacks();

    await logBillingEvent({
      userId,
      category: 'billing',
      action: 'BILLING_CONTEXT_VIEWED',
      status: 'success',
      ipAddress: req.ip,
      countryCode: region.countryCode,
      metadata: { currencyCode: region.currencyCode },
    });

    res.json({
      user: {
        id: userId,
        name: 'Local Demo User',
        role: 'Account Owner',
      },
      region: {
        ...region,
        ip: req.ip || '192.0.2.45',
        detectedAutomatically: true,
      },
      currentPlanId: subscription?.plan_id ?? 'free',
      subscription,
      plans: plans.map((plan) => ({
        ...plan,
        price: formatRegionalPrice(Number(plan.monthly_usd ?? plan.monthlyUsd), region),
      })),
      paidPlanBenefits: PAID_PLAN_BENEFITS,
      downloadablePacks: packs,
      invoices,
      guarantees: [
        { title: '30-Day Money-Back Guarantee', description: 'Not satisfied? Get a full refund within 30 days.' },
        { title: 'Secure Checkout', description: 'Your payment information is encrypted and secure.' },
        { title: 'No Hidden Fees', description: 'Transparent pricing with no surprise charges.' },
      ],
    });
  } catch (error) {
    next(error);
  }
});

billingRouter.post('/checkout', async (req, res, next) => {
  try {
    const userId = getUserId(req);
    const { planId, email } = req.body || {};
    const region = getPricingRegion(req);
    const plans = await loadPlans();
    const plan = plans.find((p: any) => p.id === planId);

    if (!plan) return res.status(404).json({ error: 'Plan not found' });

    if (plan.id === 'enterprise') {
      await logBillingEvent({ userId, category: 'billing', action: 'ENTERPRISE_CONTACT_REQUESTED', planId, status: 'success', ipAddress: req.ip, countryCode: region.countryCode });
      return res.json({ checkoutUrl: `${process.env.PUBLIC_WEB_URL || 'http://localhost:3800'}/contact-sales?plan=enterprise` });
    }

    const checkout = await revenueCatService.createCheckout({
      userId,
      planId,
      productId: plan.revenuecat_product_id || plan.revenueCatProductId,
      email,
      returnUrl: `${process.env.PUBLIC_WEB_URL || 'http://localhost:3800'}/billing`,
    });

    await logBillingEvent({
      userId,
      category: 'billing',
      action: 'CHECKOUT_STARTED',
      planId,
      provider: 'revenuecat',
      status: 'success',
      ipAddress: req.ip,
      countryCode: region.countryCode,
      metadata: checkout,
    });

    res.json(checkout);
  } catch (error) {
    next(error);
  }
});

billingRouter.get('/history', async (req, res, next) => {
  try {
    const userId = getUserId(req);
    res.json(await loadInvoices(userId));
  } catch (error) {
    next(error);
  }
});

billingRouter.get('/packs/:packId/download', async (req, res, next) => {
  try {
    const { packId } = req.params;
    const result = await pool.query('SELECT * FROM billing_downloadable_packs WHERE id=$1 AND is_active=true', [packId]);
    const pack = result.rows[0];
    if (!pack) return res.status(404).json({ error: 'Pack not found' });

    await logBillingEvent({
      userId: getUserId(req),
      category: 'billing',
      action: 'PACK_DOWNLOADED',
      status: 'success',
      ipAddress: req.ip,
      metadata: { packId },
    });

    const body = Buffer.from(`iSaveCloud ${pack.title}\n\n${pack.description}\nGenerated: ${new Date().toISOString()}\n`);
    res.setHeader('Content-Type', pack.file_type || 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${pack.file_name}"`);
    res.send(body);
  } catch (error) {
    next(error);
  }
});

billingRouter.post('/revenuecat/webhook', async (req, res, next) => {
  try {
    const secret = process.env.REVENUECAT_WEBHOOK_SECRET;
    const signature = String(req.headers['x-revenuecat-signature'] || '');

    if (secret && signature) {
      const digest = crypto.createHmac('sha256', secret).update(JSON.stringify(req.body)).digest('hex');
      if (signature !== digest) {
        return res.status(401).json({ error: 'Invalid webhook signature' });
      }
    }

    const event = req.body?.event || req.body;
    await pool.query(
      `INSERT INTO revenuecat_webhook_events (event_id, event_type, app_user_id, product_id, entitlement_id, payload)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (event_id) DO NOTHING`,
      [event.id || event.event_id || crypto.randomUUID(), event.type || 'UNKNOWN', event.app_user_id, event.product_id, event.entitlement_id, req.body]
    );

    await logBillingEvent({
      userId: event.app_user_id,
      category: 'revenuecat',
      action: event.type || 'WEBHOOK_RECEIVED',
      provider: 'revenuecat',
      status: 'success',
      metadata: event,
    });

    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

async function loadPlans() {
  try {
    const result = await pool.query('SELECT * FROM billing_plans ORDER BY sort_order ASC');
    if (result.rows.length) return result.rows;
  } catch {
    // migration may not have been applied yet; use in-code catalog
  }
  return DEFAULT_BILLING_PLANS.map((p, index) => ({
    id: p.id,
    name: p.name,
    subtitle: p.subtitle,
    monthly_usd: p.monthlyUsd,
    storage_gb: p.storageGb,
    recovery_cases_limit: p.recoveryCasesLimit,
    device_tracking_limit: p.deviceTrackingLimit,
    evidence_export_tier: p.evidenceExportTier,
    cloud_backup_gb: p.cloudBackupGb,
    priority_support: p.prioritySupport,
    api_access: p.apiAccess,
    analytics: p.analytics,
    custom_integrations: p.customIntegrations,
    revenuecat_entitlement: p.revenueCatEntitlement,
    revenuecat_product_id: p.revenueCatProductId,
    sort_order: index + 1,
    is_popular: p.isPopular,
  }));
}

async function loadSubscription(userId: string) {
  try {
    const result = await pool.query('SELECT * FROM user_subscriptions WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1', [userId]);
    return result.rows[0] || null;
  } catch {
    return null;
  }
}

async function loadInvoices(userId: string) {
  try {
    const result = await pool.query('SELECT * FROM billing_invoices WHERE user_id=$1 ORDER BY issued_at DESC LIMIT 10', [userId]);
    return result.rows;
  } catch {
    return [];
  }
}

async function loadPacks() {
  try {
    const result = await pool.query('SELECT * FROM billing_downloadable_packs WHERE is_active=true ORDER BY created_at ASC');
    if (result.rows.length) return result.rows;
  } catch {}
  return [
    { id: 'plan-comparison', title: 'Plan Comparison (PDF)', description: 'Detailed feature comparison', file_name: 'plan-comparison.pdf', file_type: 'application/pdf' },
    { id: 'pricing-guide', title: 'Pricing Guide (PDF)', description: 'Complete pricing information', file_name: 'pricing-guide.pdf', file_type: 'application/pdf' },
    { id: 'api-documentation', title: 'API Documentation (PDF)', description: 'Integration and API reference', file_name: 'api-documentation.pdf', file_type: 'application/pdf' },
    { id: 'security-whitepaper', title: 'Security Whitepaper (PDF)', description: 'Security and compliance overview', file_name: 'security-whitepaper.pdf', file_type: 'application/pdf' },
  ];
}

async function logBillingEvent(input: any) {
  try {
    await pool.query(
      `INSERT INTO billing_events (user_id, category, action, plan_id, provider, status, ip_address, country_code, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [input.userId, input.category, input.action, input.planId, input.provider, input.status || 'success', input.ipAddress, input.countryCode, input.metadata || {}]
    );
  } catch {
    // never block billing UX for telemetry
  }
}
