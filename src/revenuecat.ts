import { Platform } from 'react-native';

type PlanId = 'basic' | 'pro' | 'enterprise';

type RevenueCatResult<T = undefined> = {
  ok: boolean;
  message: string;
  data?: T;
};

const REVENUECAT_API_KEY =
  process.env.NEXT_PUBLIC_REVENUECAT_PUBLIC_KEY ||
  process.env.REVENUECAT_PUBLIC_KEY ||
  'test_jSjytXTaOOpctezPADpFIlLTpkv';

const ENTITLEMENT_BY_PLAN: Record<PlanId, string> = {
  basic: 'basic_access',
  pro: 'pro_access',
  enterprise: 'enterprise_access',
};

const PRODUCT_ID_BY_PLAN: Record<PlanId, string> = {
  basic: 'isavecloud_basic_monthly',
  pro: 'isavecloud_pro_monthly',
  enterprise: 'isavecloud_enterprise_monthly',
};

function isNativePlatform() {
  return Platform.OS === 'ios' || Platform.OS === 'android';
}

function getPurchasesModule(): any | null {
  if (!isNativePlatform()) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('react-native-purchases');
    return mod?.default || mod;
  } catch {
    return null;
  }
}

function getPurchasesUiModule(): any | null {
  if (!isNativePlatform()) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('react-native-purchases-ui');
    return mod?.default || mod;
  } catch {
    return null;
  }
}

export async function configureRevenueCat(appUserID?: string): Promise<RevenueCatResult> {
  const Purchases = getPurchasesModule();
  if (!Purchases) {
    return {
      ok: false,
      message: 'RevenueCat SDK not available on this platform/build. Install react-native-purchases and run pods for iOS.',
    };
  }

  if (!REVENUECAT_API_KEY) {
    return {
      ok: false,
      message: 'RevenueCat public key is missing. Set NEXT_PUBLIC_REVENUECAT_PUBLIC_KEY before configuring purchases.',
    };
  }

  try {
    await Purchases.configure({ apiKey: REVENUECAT_API_KEY, appUserID });
    return { ok: true, message: 'RevenueCat configured successfully.' };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : 'Failed to configure RevenueCat.',
    };
  }
}

function getActivePaidPlan(customerInfo: any): PlanId | null {
  for (const planId of Object.keys(ENTITLEMENT_BY_PLAN) as PlanId[]) {
    const entitlement = customerInfo?.entitlements?.all?.[ENTITLEMENT_BY_PLAN[planId]];
    if (entitlement?.isActive === true) {
      return planId;
    }
  }

  return null;
}

export async function getCustomerInfo(): Promise<RevenueCatResult<any>> {
  const Purchases = getPurchasesModule();
  if (!Purchases) {
    return { ok: false, message: 'RevenueCat SDK unavailable.', data: undefined };
  }

  try {
    const customerInfo = await Purchases.getCustomerInfo();
    return { ok: true, message: 'Customer info retrieved.', data: customerInfo };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : 'Failed to retrieve customer info.',
      data: undefined,
    };
  }
}

export async function hasProEntitlement(): Promise<RevenueCatResult<{ active: boolean }>> {
  const infoResult = await getCustomerInfo();
  if (!infoResult.ok || !infoResult.data) {
    return {
      ok: false,
      message: infoResult.message,
      data: { active: false },
    };
  }

  const activePlan = getActivePaidPlan(infoResult.data);
  const active = activePlan !== null;

  return {
    ok: true,
    message: active
      ? `Subscription active: ${ENTITLEMENT_BY_PLAN[activePlan]}`
      : 'No active paid RevenueCat entitlement found.',
    data: { active },
  };
}

export async function purchasePlan(planId: PlanId): Promise<RevenueCatResult> {
  const Purchases = getPurchasesModule();
  if (!Purchases) {
    return { ok: false, message: 'RevenueCat SDK unavailable.' };
  }

  try {
    const offerings = await Purchases.getOfferings();
    const current = offerings?.current;
    if (!current) {
      return { ok: false, message: 'No current offering configured in RevenueCat.' };
    }

    const targetProductId = PRODUCT_ID_BY_PLAN[planId];
    const targetPackage = current.availablePackages?.find(
      (pkg: any) =>
        pkg?.product?.identifier === targetProductId ||
        pkg?.storeProduct?.identifier === targetProductId ||
        pkg?.identifier === planId,
    );

    if (!targetPackage) {
      return {
        ok: false,
        message: `Package not found for ${planId}. Expected RevenueCat product identifier: ${targetProductId}`,
      };
    }

    await Purchases.purchasePackage(targetPackage);

    const entitlementResult = await hasProEntitlement();
    return {
      ok: true,
      message: entitlementResult.data?.active
        ? 'Purchase successful and entitlement is active.'
        : 'Purchase successful. Entitlement sync may still be in progress.',
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Purchase failed.';
    return { ok: false, message };
  }
}

export async function restoreRevenueCatPurchases(): Promise<RevenueCatResult> {
  const Purchases = getPurchasesModule();
  if (!Purchases) {
    return { ok: false, message: 'RevenueCat SDK unavailable.' };
  }

  try {
    await Purchases.restorePurchases();
    const entitlementResult = await hasProEntitlement();
    return {
      ok: true,
      message: entitlementResult.data?.active
        ? 'Purchases restored and entitlement is active.'
        : 'Restore completed. No active Pro entitlement found.',
    };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : 'Restore failed.',
    };
  }
}

export async function presentRevenueCatPaywall(): Promise<RevenueCatResult> {
  const RevenueCatUI = getPurchasesUiModule();
  if (!RevenueCatUI) {
    return {
      ok: false,
      message: 'RevenueCat Paywall UI unavailable. Install react-native-purchases-ui and configure a Paywall in the RevenueCat dashboard.',
    };
  }

  try {
    const result = await RevenueCatUI.presentPaywallIfNeeded({ requiredEntitlementIdentifier: ENTITLEMENT_BY_PLAN.pro });
    return {
      ok: true,
      message: `Paywall flow completed with result: ${String(result)}`,
    };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : 'Failed to present paywall.',
    };
  }
}
