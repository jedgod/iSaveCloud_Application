import { useEffect, useState } from "react";
import { Text } from "react-native";
import { Screen } from "../../src/components/Screen";
import { Card } from "../../src/components/Card";
import { cloudService } from "../../src/features/cloud/cloud.service";
import { deviceService } from "../../src/features/devices/device.service";
export default function Dashboard(){const [files,setFiles]=useState(0); const [devices,setDevices]=useState(0); useEffect(()=>{cloudService.list().then(d=>setFiles(d.length)).catch(()=>{});deviceService.list().then(d=>setDevices(d.length)).catch(()=>{});},[]); return <Screen title="Dashboard"><Card><Text style={{fontSize:18,fontWeight:"900"}}>Cloud Overview</Text><Text>Files: {files}</Text><Text>Devices: {devices}</Text><Text>Secure vault and backup status connected to API.</Text></Card></Screen>}
