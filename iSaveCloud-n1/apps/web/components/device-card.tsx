import { Smartphone, ShieldAlert } from "lucide-react";
import { Card, CardTitle } from "./ui/card";
export function DeviceCard() { return <Card><div className="flex items-center justify-between"><div><CardTitle>Jerry iPhone</CardTitle><p className="text-sm text-slate-500">iPhone 15 Pro · SAFE · Serial ending 1234</p></div><Smartphone className="text-slate-700" /></div><div className="mt-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">Native Find My guidance complete</div><button className="btn mt-4"><ShieldAlert className="mr-2" size={16}/>Open Theft Response</button></Card>; }
