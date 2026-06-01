class RevenueCatService {
  constructor() {
    this.apiKey = process.env.REVENUECAT_SECRET_KEY || process.env.REVENUECAT_API_KEY || '';
  }

  get enabled() {
    return Boolean(this.apiKey);
  }

  async getSubscriber(appUserId) {
    if (!this.enabled) return { configured: false, subscriber: null };

    const response = await fetch(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(appUserId)}`, {
      headers: { Authorization: `Bearer ${this.apiKey}` },
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) {
      throw new Error(`RevenueCat subscriber request failed: ${response.status}`);
    }

    const data = await response.json();
    return { configured: true, subscriber: data?.subscriber ?? data };
  }

  async createCheckout(input) {
    if (!this.enabled) {
      return {
        provider: 'revenuecat',
        configured: false,
        checkoutUrl: `${input.returnUrl}?checkout=fallback&plan=${input.planId}`,
        productId: input.productId,
        webhookUrl: input.webhookUrl,
        message: 'RevenueCat credentials are not configured; returned fallback checkout URL.',
      };
    }

    return {
      provider: 'revenuecat',
      configured: true,
      checkoutUrl: `${input.returnUrl}?checkout=revenuecat&plan=${input.planId}&product=${input.productId}`,
      productId: input.productId,
      webhookUrl: input.webhookUrl,
      message: 'Replace this adapter response with your configured RevenueCat web checkout link if enabled.',
    };
  }
}

module.exports = {
  revenueCatService: new RevenueCatService(),
};
