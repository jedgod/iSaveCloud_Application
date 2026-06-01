import { useEffect, useState } from "react";
import { Pressable, Text } from "react-native";
import { Screen } from "../../src/components/Screen";
import { Card } from "../../src/components/Card";
import { deviceService } from "../../src/features/devices/device.service";
import type { Device } from "../../src/services/api/types";
export default function Devices(){const [items,setItems]=useState<Device[]>([]); const load=()=>deviceService.list().then(setItems).catch(()=>{}); useEffect(load,[]); return <Screen title="Devices">{items.map(d=><Card key={d.id}><Text style={{fontWeight:"900"}}>{d.name}</Text><Text>{d.platform} • {d.trusted?"Trusted":"Untrusted"}</Text><Pressable onPress={async()=>{await deviceService.revoke(d.id);load();}}><Text style={{color:"#dc2626"}}>Revoke</Text></Pressable></Card>)}</Screen>}
