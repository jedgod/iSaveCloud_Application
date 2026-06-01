import { useEffect, useState } from "react";
import { Text } from "react-native";
import { Screen } from "../../src/components/Screen";
import { Card } from "../../src/components/Card";
import { billingService } from "../../src/features/subscriptions/billing.service";
import type { Plan } from "../../src/services/api/types";
export default function Billing(){const [plans,setPlans]=useState<Plan[]>([]); useEffect(()=>{billingService.plans().then(setPlans).catch(()=>{})},[]); return <Screen title="Billing">{plans.map(p=><Card key={p.id}><Text style={{fontWeight:"900",fontSize:18}}>{p.name}</Text><Text>${p.price}/mo • {p.storageGb}GB</Text>{p.features.map(f=><Text key={f}>• {f}</Text>)}</Card>)}</Screen>}
