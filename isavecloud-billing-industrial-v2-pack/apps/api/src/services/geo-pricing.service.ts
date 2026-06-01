import type { Request } from 'express';

export type PricingRegion = {
  countryCode: string;
  countryName: string;
  currencyCode: string;
  currencySymbol: string;
  fxRateToUsd: number;
  taxLabel: string;
  taxRate: number;
};

const REGIONS: Record<string, PricingRegion> = {
  US: { countryCode: 'US', countryName: 'United States', currencyCode: 'USD', currencySymbol: '$', fxRateToUsd: 1, taxLabel: 'Sales tax', taxRate: 0 },
  CA: { countryCode: 'CA', countryName: 'Canada', currencyCode: 'CAD', currencySymbol: 'C$', fxRateToUsd: 1.36, taxLabel: 'GST/HST', taxRate: 0.05 },
  GB: { countryCode: 'GB', countryName: 'United Kingdom', currencyCode: 'GBP', currencySymbol: '£', fxRateToUsd: 0.79, taxLabel: 'VAT', taxRate: 0.2 },
  EU: { countryCode: 'EU', countryName: 'European Union', currencyCode: 'EUR', currencySymbol: '€', fxRateToUsd: 0.92, taxLabel: 'VAT', taxRate: 0.2 },
  NG: { countryCode: 'NG', countryName: 'Nigeria', currencyCode: 'NGN', currencySymbol: '₦', fxRateToUsd: 1500, taxLabel: 'VAT', taxRate: 0.075 },
  GH: { countryCode: 'GH', countryName: 'Ghana', currencyCode: 'GHS', currencySymbol: 'GH₵', fxRateToUsd: 13.5, taxLabel: 'VAT', taxRate: 0.125 },
  ZA: { countryCode: 'ZA', countryName: 'South Africa', currencyCode: 'ZAR', currencySymbol: 'R', fxRateToUsd: 18.5, taxLabel: 'VAT', taxRate: 0.15 },
  IN: { countryCode: 'IN', countryName: 'India', currencyCode: 'INR', currencySymbol: '₹', fxRateToUsd: 83.2, taxLabel: 'GST', taxRate: 0.18 },
};

export function detectCountry(req: Request) {
  const explicit = String(req.query.country || req.headers['x-isave-country'] || '').toUpperCase();
  if (explicit && REGIONS[explicit]) return explicit;

  const cf = String(req.headers['cf-ipcountry'] || '').toUpperCase();
  if (cf && REGIONS[cf]) return cf;

  const vercel = String(req.headers['x-vercel-ip-country'] || '').toUpperCase();
  if (vercel && REGIONS[vercel]) return vercel;

  const lang = String(req.headers['accept-language'] || '').toLowerCase();
  if (lang.includes('en-gb')) return 'GB';
  if (lang.includes('en-ca')) return 'CA';
  if (lang.includes('en-ng')) return 'NG';
  if (lang.includes('en-gh')) return 'GH';
  if (lang.includes('en-za')) return 'ZA';
  if (lang.includes('hi-in') || lang.includes('en-in')) return 'IN';
  return 'US';
}

export function getPricingRegion(req: Request): PricingRegion {
  return REGIONS[detectCountry(req)] || REGIONS.US;
}

export function formatRegionalPrice(monthlyUsd: number, region: PricingRegion) {
  const localized = monthlyUsd * region.fxRateToUsd;
  return {
    amount: Number(localized.toFixed(localized >= 100 ? 0 : 2)),
    display: monthlyUsd === 0 ? `${region.currencySymbol}0` : `${region.currencySymbol}${localized.toFixed(localized >= 100 ? 0 : 2)}`,
    currencyCode: region.currencyCode,
    monthlyUsd,
  };
}
