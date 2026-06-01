import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import { Screen } from "../../src/components/Screen";
import { Card } from "../../src/components/Card";
import { cloudService } from "../../src/features/cloud/cloud.service";
import type { FileItem } from "../../src/services/api/types";
export default function Files(){const [items,setItems]=useState<FileItem[]>([]); const load=()=>cloudService.list().then(setItems).catch(()=>{}); useEffect(load,[]); async function pick(){const r=await DocumentPicker.getDocumentAsync({copyToCacheDirectory:true}); if(!r.canceled){const a=r.assets[0]; await cloudService.uploadLocal(a.uri,a.name,a.mimeType??"application/octet-stream"); load();}} return <Screen title="Files"><Pressable onPress={pick} style={{backgroundColor:"#2563eb",padding:14,borderRadius:14}}><Text style={{color:"white",fontWeight:"800",textAlign:"center"}}>Upload File</Text></Pressable>{items.map(f=><Card key={f.id}><Text style={{fontWeight:"900"}}>{f.name}</Text><Text>{f.type}</Text></Card>)}</Screen>}
