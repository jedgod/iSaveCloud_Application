const REGIONS = {
  US: { countryCode: 'US', countryName: 'United States', currencyCode: 'USD', currencySymbol: '$', locale: 'en-US', fxRateToUsd: 1, taxLabel: 'Sales tax', taxRate: 0 },
  CA: { countryCode: 'CA', countryName: 'Canada', currencyCode: 'CAD', currencySymbol: 'C$', locale: 'en-CA', fxRateToUsd: 1.36, taxLabel: 'GST/HST', taxRate: 0.05 },
  GB: { countryCode: 'GB', countryName: 'United Kingdom', currencyCode: 'GBP', currencySymbol: '£', locale: 'en-GB', fxRateToUsd: 0.79, taxLabel: 'VAT', taxRate: 0.2 },
  EU: { countryCode: 'EU', countryName: 'European Union', currencyCode: 'EUR', currencySymbol: '€', locale: 'de-DE', fxRateToUsd: 0.92, taxLabel: 'VAT', taxRate: 0.2 },
  NG: { countryCode: 'NG', countryName: 'Nigeria', currencyCode: 'NGN', currencySymbol: '₦', locale: 'en-NG', fxRateToUsd: 1500, taxLabel: 'VAT', taxRate: 0.075 },
  GH: { countryCode: 'GH', countryName: 'Ghana', currencyCode: 'GHS', currencySymbol: 'GH₵', locale: 'en-GH', fxRateToUsd: 13.5, taxLabel: 'VAT', taxRate: 0.125 },
  ZA: { countryCode: 'ZA', countryName: 'South Africa', currencyCode: 'ZAR', currencySymbol: 'R', locale: 'en-ZA', fxRateToUsd: 18.5, taxLabel: 'VAT', taxRate: 0.15 },
  IN: { countryCode: 'IN', countryName: 'India', currencyCode: 'INR', currencySymbol: '₹', locale: 'en-IN', fxRateToUsd: 83.2, taxLabel: 'GST', taxRate: 0.18 },
};

function getLocaleForCurrency(region) {
  return region?.locale || 'en-US';
}

function getCurrencySymbol(locale, currencyCode) {
  try {
    const symbol = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: currencyCode,
      currencyDisplay: 'symbol',
      maximumFractionDigits: 0,
    }).formatToParts(0).find((part) => part.type === 'currency');
    return symbol?.value || currencyCode;
  } catch {
    return currencyCode;
  }
}

function detectCountry(req) {
  const request = req || {};
  const query = request.query || {};
  const headers = request.headers || {};

  const explicit = String(query.country || headers['x-isave-country'] || '').toUpperCase();
  if (explicit && REGIONS[explicit]) return explicit;

  const cf = String(headers['cf-ipcountry'] || '').toUpperCase();
  if (cf && REGIONS[cf]) return cf;

  const vercel = String(headers['x-vercel-ip-country'] || '').toUpperCase();
  if (vercel && REGIONS[vercel]) return vercel;

  const lang = String(headers['accept-language'] || '').toLowerCase();
  if (lang.includes('en-gb')) return 'GB';
  if (lang.includes('en-ca')) return 'CA';
  if (lang.includes('en-ng')) return 'NG';
  if (lang.includes('en-gh')) return 'GH';
  if (lang.includes('en-za')) return 'ZA';
  if (lang.includes('hi-in') || lang.includes('en-in')) return 'IN';
  if (lang.includes('fr') || lang.includes('de') || lang.includes('es') || lang.includes('it')) return 'EU';
  return 'US';
}

function getPricingRegion(req) {
  return REGIONS[detectCountry(req)] || REGIONS.US;
}

function formatRegionalPrice(monthlyUsd, region) {
  const locale = getLocaleForCurrency(region);
  const localized = Number(monthlyUsd) * (region.fxRateToUsd || 1);
  const precision = localized >= 100 ? 0 : 2;
  const formatter = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: region.currencyCode,
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  });

  return {
    amount: Number(localized.toFixed(precision)),
    display: formatter.format(localized),
    currencyCode: region.currencyCode,
    currencySymbol: getCurrencySymbol(locale, region.currencyCode),
    monthlyUsd,
  };
}

module.exports = {
  detectCountry,
  getPricingRegion,
  formatRegionalPrice,
};
