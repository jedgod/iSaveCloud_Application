import axios from 'axios';

export type RevenueCatCheckoutInput = {
  userId: string;
  planId: string;
  productId: string;
  email?: string;
  returnUrl: string;
};

export class RevenueCatService {
  private apiKey = process.env.REVENUECAT_API_KEY || '';
  private projectId = process.env.REVENUECAT_PROJECT_ID || '';

  private get enabled() {
    return Boolean(this.apiKey && this.projectId);
  }

  async getSubscriber(appUserId: string) {
    if (!this.enabled) return { configured: false, subscriber: null };

    const response = await axios.get(
      `https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(appUserId)}`,
      { headers: { Authorization: `Bearer ${this.apiKey}` }, timeout: 8000 }
    );

    return { configured: true, subscriber: response.data?.subscriber ?? response.data };
  }

  async createCheckout(input: RevenueCatCheckoutInput) {
    // RevenueCat web checkout availability depends on your project/app configuration.
    // This adapter centralizes the integration so you can replace the fallback with the live endpoint.
    if (!this.enabled) {
      return {
        provider: 'revenuecat',
        configured: false,
        checkoutUrl: `${input.returnUrl}?checkout=fallback&plan=${input.planId}`,
        message: 'RevenueCat credentials are not configured; returned fallback checkout URL.',
      };
    }

    return {
      provider: 'revenuecat',
      configured: true,
      checkoutUrl: `${input.returnUrl}?checkout=revenuecat&plan=${input.planId}&product=${input.productId}`,
      message: 'Replace this adapter response with your configured RevenueCat web checkout link if enabled.',
    };
  }
}

export const revenueCatService = new RevenueCatService();
