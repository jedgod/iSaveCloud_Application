import React, { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Smartphone } from "lucide-react-native";
import { Card } from "../../src/components/ui";
import { getDevices } from "../../src/services/devices";
import { colors } from "../../src/theme/colors";
export default function MyDevices() { const [devices,setDevices]=useState<any[]>([]); useEffect(()=>{getDevices().then(setDevices)},[]); return <ScrollView contentContainerStyle={styles.page}><Text style={styles.title}>My Devices</Text>{devices.length===0?<Card><Text>No devices registered yet.</Text></Card>:devices.map(d=><Card key={d.id} style={{marginBottom:12}}><View style={{flexDirection:"row",gap:14}}><Smartphone color={colors.blue} size={38}/><View><Text style={styles.name}>{d.device_name}</Text><Text style={styles.meta}>{d.brand} {d.model} • {d.os_family} {d.os_version}</Text><Text style={styles.meta}>{d.trust_status}</Text></View></View></Card>)}</ScrollView> }
const styles=StyleSheet.create({page:{flexGrow:1,backgroundColor:colors.bg,padding:22,paddingTop:58},title:{fontSize:30,fontWeight:"900",color:colors.text,marginBottom:16},name:{fontSize:20,fontWeight:"900",color:colors.text},meta:{color:colors.muted,marginTop:4}});
