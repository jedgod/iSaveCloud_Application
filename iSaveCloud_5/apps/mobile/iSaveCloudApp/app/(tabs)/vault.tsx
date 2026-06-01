import { useEffect, useState } from "react";
import { Pressable, Text, TextInput } from "react-native";
import { Screen } from "../../src/components/Screen";
import { Card } from "../../src/components/Card";
import { vaultService } from "../../src/features/vault/vault.service";
import type { VaultItem } from "../../src/services/api/types";
export default function Vault(){const [pin,setPin]=useState(""); const [token,setToken]=useState(""); const [items,setItems]=useState<VaultItem[]>([]); useEffect(()=>{vaultService.list().then(setItems).catch(()=>{})},[]); return <Screen title="Secure Vault"><Card><TextInput placeholder="PIN" secureTextEntry value={pin} onChangeText={setPin}/><Pressable onPress={async()=>setToken((await vaultService.unlock(pin)).vaultToken)}><Text style={{color:"#2563eb",fontWeight:"900"}}>Unlock Vault</Text></Pressable><Text>{token?"Vault unlocked temporarily":"Locked"}</Text></Card>{items.map(v=><Card key={v.id}><Text style={{fontWeight:"900"}}>{v.title}</Text><Text>{v.maskedValue??"••••••"}</Text></Card>)}</Screen>}
