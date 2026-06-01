import { api } from './api';

export async function startCheckout(priceId: string, plan: string) {
  const res = await api.raw.post('/billing/checkout', { priceId, plan });
  window.location.href = res.data.url;
}

export async function openBillingPortal() {
  const res = await api.raw.post('/billing/portal');
  window.location.href = res.data.url;
}
