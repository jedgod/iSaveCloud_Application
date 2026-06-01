import { Router } from "express";
import { z } from "zod";
import Stripe from "stripe";
import { pool } from "../db";

export const billingRouter = Router();

type BillingInterval = "monthly" | "yearly";

type RegionPricing = {
  currency: string;
  symbol: string;
  rateFromUsd: number;
  taxLabel: string;
  taxRate: number;
  zone: string;
};

const REGION_PRICING: Record<string, RegionPricing> = {
  US: { currency: "USD", symbol: "$", rateFromUsd: 1, taxLabel: "Estimated sales tax", taxRate: 0.06, zone: "United States" },
  CA: { currency: "CAD", symbol: "CA$", rateFromUsd: 1.36, taxLabel: "Estimated GST/HST", taxRate: 0.13, zone: "Canada" },
  GB: { currency: "GBP", symbol: "£", rateFromUsd: 0.79, taxLabel: "VAT", taxRate: 0.2, zone: "United Kingdom" },
  EU: { currency: "EUR", symbol: "€", rateFromUsd: 0.92, taxLabel: "VAT", taxRate: 0.2, zone: "European Union" },
  NG: { currency: "NGN", symbol: "₦", rateFromUsd: 1500, taxLabel: "VAT", taxRate: 0.075, zone: "Nigeria" },
  GH: { currency: "GHS", symbol: "₵", rateFromUsd: 14.5, taxLabel: "VAT", taxRate: 0.125, zone: "Ghana" },
  IN: { currency: "INR", symbol: "₹", rateFromUsd: 83, taxLabel: "GST", taxRate: 0.18, zone: "India" },
  DEFAULT: { currency: "USD", symbol: "$", rateFromUsd: 1, taxLabel: "Estimated tax", taxRate: 0.06, zone: "Global" },
};

function detectCountry(req: any) {
  const headerCountry =
    req.headers["cf-ipcountry"] ||
    req.headers["x-vercel-ip-country"] ||
    req.headers["x-country-code"] ||
    req.headers["cloudfront-viewer-country"];

  const explicit = req.query.country || req.headers["x-debug-country"];
  const value = String(explicit || headerCountry || "").toUpperCase();

  if (value) return value;

  const language = String(req.headers["accept-language"] || "").toLowerCase();
  if (language.includes("en-gb")) return "GB";
  if (language.includes("fr") || language.includes("de") || language.includes("es")) return "EU";

  return "US";
}

function regionForCountry(country: string) {
  if (["FR", "DE", "ES", "IT", "NL", "IE", "PT", "BE", "SE", "DK", "FI", "AT"].includes(country)) {
    return REGION_PRICING.EU;
  }
  return REGION_PRICING[country] || REGION_PRICING.DEFAULT;
}

function convertUsdCents(usdCents: number, region: RegionPricing) {
  const raw = (usdCents / 100) * region.rateFromUsd;
  if (region.currency === "NGN") return Math.round(raw / 50) * 50;
  if (region.currency === "GHS" || region.currency === "INR") return Math.round(raw);
  return Math.round(raw * 100) / 100;
}

function formatMoney(amount: number, region: RegionPricing) {
  return `${region.symbol}${amount.toLocaleString(undefined, { maximumFractionDigits: amount % 1 ? 2 : 0 })}`;
}

billingRouter.get("/api/billing/pricing", async (req, res) => {
  const country = detectCountry(req);
  const region = regionForCountry(country);
  const interval: BillingInterval = req.query.interval === "yearly" ? "yearly" : "monthly";

  const [plansResult, addonsResult] = await Promise.all([
    pool.query("SELECT * FROM billing_plans ORDER BY monthly_usd_cents ASC"),
    pool.query("SELECT * FROM billing_addons ORDER BY monthly_usd_cents ASC"),
  ]);

  const plans = plansResult.rows.map((plan) => {
    const cents = interval === "yearly" ? plan.yearly_usd_cents : plan.monthly_usd_cents;
    const converted = convertUsdCents(cents, region);
    const monthlyEquivalent = interval === "yearly" ? converted / 12 : converted;
    return {
      id: plan.id,
      name: plan.name,
      tier: plan.tier,
      description: plan.description,
      includedStorageGb: plan.included_storage_gb,
      includedDevices: plan.included_devices,
      includedCardSlots: plan.included_card_slots,
      isEnterprise: plan.is_enterprise,
      features: plan.features,
      price: {
        interval,
        amount: converted,
        display: plan.id === "free" ? "Free" : formatMoney(converted, region),
        monthlyEquivalentDisplay: plan.id === "free" ? "Free" : formatMoney(monthlyEquivalent, region),
        currency: region.currency,
        symbol: region.symbol,
      },
      estimatedTax: {
        label: region.taxLabel,
        rate: region.taxRate,
        display: `${Math.round(region.taxRate * 100)}%`,
      },
    };
  });

  const addons = addonsResult.rows.map((addon) => {
    const amount = convertUsdCents(addon.monthly_usd_cents, region);
    return {
      id: addon.id,
      name: addon.name,
      description: addon.description,
      unitLabel: addon.unit_label,
      price: {
        amount,
        display: formatMoney(amount, region),
        currency: region.currency,
      },
    };
  });

  await pool.query(
    `INSERT INTO billing_events (category, currency, region_code, metadata)
     VALUES ($1, $2, $3, $4)`,
    ["PRICING_VIEWED", region.currency, country, { interval, zone: region.zone, ipHeaders: req.headers }]
  );

  res.json({
    country,
    region: region.zone,
    currency: region.currency,
    symbol: region.symbol,
    interval,
    plans,
    addons,
  });
});

billingRouter.get("/api/billing/account/:userId", async (req, res) => {
  const { userId } = req.params;
  const result = await pool.query(
    `SELECT us.*, bp.name AS plan_name, bp.tier
     FROM user_subscriptions us
     JOIN billing_plans bp ON bp.id = us.plan_id
     WHERE us.user_id=$1
     ORDER BY us.created_at DESC
     LIMIT 1`,
    [userId]
  );

  res.json(result.rows[0] || null);
});

billingRouter.get("/api/billing/invoices/:userId", async (req, res) => {
  const { userId } = req.params;
  const result = await pool.query(
    `SELECT * FROM billing_invoices WHERE user_id=$1 ORDER BY created_at DESC LIMIT 20`,
    [userId]
  );
  res.json(result.rows);
});

const checkoutSchema = z.object({
  userId: z.string().min(1),
  planId: z.string().min(1),
  interval: z.enum(["monthly", "yearly"]).default("monthly"),
  country: z.string().optional(),
});

billingRouter.post("/api/billing/checkout", async (req, res) => {
  const body = checkoutSchema.parse(req.body);
  const country = body.country?.toUpperCase() || detectCountry(req);
  const region = regionForCountry(country);

  const planResult = await pool.query("SELECT * FROM billing_plans WHERE id=$1", [body.planId]);
  const plan = planResult.rows[0];

  if (!plan) return res.status(404).json({ error: "Plan not found" });

  await pool.query(
    `INSERT INTO billing_events (user_id, category, plan_id, currency, region_code, metadata)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [body.userId, "CHECKOUT_STARTED", body.planId, region.currency, country, body]
  );

  if (body.planId === "free") {
    const sub = await pool.query(
      `INSERT INTO user_subscriptions (user_id, plan_id, status, billing_interval, currency, region_code)
       VALUES ($1, $2, 'ACTIVE', $3, $4, $5)
       RETURNING *`,
      [body.userId, body.planId, body.interval, region.currency, country]
    );
    return res.json({ mode: "free", subscription: sub.rows[0], redirectUrl: `${process.env.PUBLIC_WEB_URL || "http://localhost:3000"}/billing?status=free_active` });
  }

  // Stripe-ready placeholder. In production create prices in Stripe and map planId/interval to price IDs.
  if (!process.env.STRIPE_SECRET_KEY || process.env.STRIPE_SECRET_KEY.includes("replace_me")) {
    return res.json({
      mode: "demo",
      message: "Stripe key not configured. Use this as a demo checkout response.",
      redirectUrl: `${process.env.PUBLIC_WEB_URL || "http://localhost:3000"}/billing?status=demo_checkout&plan=${body.planId}`,
    });
  }

  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, { apiVersion: "2024-06-20" as any });
  const amountUsdCents = body.interval === "yearly" ? plan.yearly_usd_cents : plan.monthly_usd_cents;

  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    success_url: `${process.env.PUBLIC_WEB_URL}/billing?status=success`,
    cancel_url: `${process.env.PUBLIC_WEB_URL}/billing?status=cancelled`,
    line_items: [
      {
        price_data: {
          currency: "usd",
          recurring: { interval: body.interval === "yearly" ? "year" : "month" },
          product_data: { name: plan.name, description: plan.description },
          unit_amount: amountUsdCents,
        },
        quantity: 1,
      },
    ],
    metadata: { userId: body.userId, planId: body.planId, region: country },
  });

  res.json({ mode: "stripe", sessionId: session.id, redirectUrl: session.url });
});
