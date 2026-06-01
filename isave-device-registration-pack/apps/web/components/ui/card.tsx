import * as React from "react"; import { cn } from "@/lib/utils";
export const Card=({className,...p}:React.HTMLAttributes<HTMLDivElement>)=><div className={cn("rounded-2xl border border-slate-200 bg-white shadow-sm",className)} {...p}/>;
export const CardHeader=({className,...p}:React.HTMLAttributes<HTMLDivElement>)=><div className={cn("border-b border-slate-100 px-5 py-4",className)} {...p}/>;
export const CardTitle=({className,...p}:React.HTMLAttributes<HTMLHeadingElement>)=><h3 className={cn("flex items-center gap-2 text-lg font-semibold text-blue-700",className)} {...p}/>;
export const CardContent=({className,...p}:React.HTMLAttributes<HTMLDivElement>)=><div className={cn("p-5",className)} {...p}/>;
