import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
export function cn(...inputs: ClassValue[]) { return twMerge(clsx(inputs)); }
export function generateDeviceId() { const hex = Math.random().toString(16).slice(2, 8).toUpperCase(); const yy = new Date().getFullYear().toString().slice(-2); return `ISC-D-${hex}-${yy}`; }
export function generateSecretCode() { const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%"; return Array.from({ length: 18 }, () => chars[Math.floor(Math.random() * chars.length)]).join(""); }
