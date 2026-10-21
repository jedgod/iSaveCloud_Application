import React, {useCallback, useEffect, useState} from 'react';
import {ActivityIndicator, Linking, Pressable, StyleSheet, Text, View} from 'react-native';
import {apiRequest} from '../../services/api';
import {createIdempotencyKey} from '../../services/idempotency';
import {useI18n} from '../../i18n/I18nProvider';

type Props = {token: string; onActivity?: (message: string) => void};
type Plan = {id: string; name: string; subtitle?: string; storageGb?: number; monthlyUsd?: number; price?: {display?: string}};
type Context = {currentPlanId?: string; plans?: Plan[]; region?: {currencyCode?: string}};

export default function PlansScreen({token, onActivity}: Props): React.JSX.Element {
  const {t} = useI18n();
  const [context, setContext] = useState<Context>({});
  const [loading, setLoading] = useState(true);
  const [busyPlan, setBusyPlan] = useState('');
  const [message, setMessage] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    try { setContext(await apiRequest<Context>('/billing/context', {token})); }
    catch (reason) { setMessage(reason instanceof Error ? reason.message : t('m.plansScreen.billingServiceIsUnavailable')); }
    finally { setLoading(false); }
  }, [token]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function choose(plan: Plan): Promise<void> {
    if (plan.id === 'free' || plan.id === context.currentPlanId) return;
    setBusyPlan(plan.id);
    setMessage('');
    try {
      const result = await apiRequest<{checkoutUrl?: string; message?: string}>('/billing/checkout', {
        method: 'POST', token,
        idempotencyKey: createIdempotencyKey(`mobile-checkout:${plan.id}`),
        body: {planId: plan.id, platform: 'mobile'},
      });
      onActivity?.(`Checkout opened for ${plan.name}`);
      if (result.checkoutUrl) await Linking.openURL(result.checkoutUrl);
      else setMessage(result.message ?? t('m.plansScreen.checkoutRequestCreated'));
    } catch (reason) { setMessage(reason instanceof Error ? reason.message : t('m.plansScreen.unableToStartCheckout')); }
    finally { setBusyPlan(''); }
  }

  if (loading) return <ActivityIndicator color="#2563ff" />;
  return (
    <View style={styles.wrap}>
      <Text style={styles.heading}>{t('m.plansScreen.subscriptionPlans')}</Text>
      <Text style={styles.body}>{t('m.plansScreen.liveCatalogAndCheckoutFrom')}</Text>
      {(context.plans ?? []).map(plan => {
        const current = plan.id === context.currentPlanId;
        return <View key={plan.id} style={[styles.card, current && styles.current]}>
          <View style={styles.row}><View style={styles.flex}><Text style={styles.name}>{plan.name}</Text><Text style={styles.body}>{plan.subtitle ?? `${plan.storageGb ?? 0} GB protected storage`}</Text></View><Text style={styles.price}>{plan.price?.display ?? (plan.monthlyUsd ? `$${plan.monthlyUsd}/mo` : '$0')}</Text></View>
          <Pressable disabled={current || busyPlan === plan.id} onPress={() => void choose(plan)} style={[styles.button, current && styles.disabled]}><Text style={styles.buttonText}>{current ? t('m.plansScreen.currentPlan') : busyPlan === plan.id ? t('m.plansScreen.opening') : t('m.plansScreen.choosePlan')}</Text></Pressable>
        </View>;
      })}
      {message ? <Text style={styles.message}>{message}</Text> : null}
    </View>
  );
}

const styles=StyleSheet.create({body:{color:'#526786',fontSize:14,lineHeight:20,marginTop:4},button:{alignItems:'center',backgroundColor:'#2563ff',borderRadius:12,marginTop:14,padding:12},buttonText:{color:'#fff',fontWeight:'900'},card:{backgroundColor:'#fff',borderColor:'#c9d8f0',borderRadius:18,borderWidth:1,padding:16},current:{borderColor:'#2563ff',borderWidth:2},disabled:{backgroundColor:'#64748b'},flex:{flex:1},heading:{color:'#071836',fontSize:24,fontWeight:'900'},message:{backgroundColor:'#eef4ff',borderRadius:12,color:'#17376b',fontWeight:'700',padding:12},name:{color:'#071836',fontSize:19,fontWeight:'900'},price:{color:'#0f56ff',fontWeight:'900'},row:{alignItems:'flex-start',flexDirection:'row',gap:12},wrap:{gap:12}});
