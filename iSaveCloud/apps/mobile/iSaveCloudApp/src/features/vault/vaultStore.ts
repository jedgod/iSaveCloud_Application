import { create } from "zustand";export const useVaultStore=create<{unlocked:boolean;setUnlocked:(v:boolean)=>void}>((set)=>({unlocked:false,setUnlocked:(unlocked)=>set({unlocked})}));
