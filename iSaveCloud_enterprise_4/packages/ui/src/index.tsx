import React from 'react';
export function Badge({children}:{children:React.ReactNode}){return <span className="rounded-full border px-2 py-1 text-xs">{children}</span>}
export function StatCard({label,value}:{label:string;value:string}){return <div className="rounded-2xl border bg-white p-5 shadow-sm"><p className="text-sm text-slate-500">{label}</p><h3 className="mt-2 text-2xl font-bold">{value}</h3></div>}
