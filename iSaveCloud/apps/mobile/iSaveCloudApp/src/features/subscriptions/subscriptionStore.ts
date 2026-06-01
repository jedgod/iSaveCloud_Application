import { create } from "zustand";export const useSubscriptionStore=create<{plan:string;setPlan:(p:string)=>void}>((set)=>({plan:"FREE",setPlan:(plan)=>set({plan})}));
