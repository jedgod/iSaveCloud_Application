import { create } from "zustand";
export const useAuthStore=create<{token?:string;setToken:(t?:string)=>void}>((set)=>({setToken:(token)=>set({token})}));
