export type Plan = "trial" | "basic" | "pro" | "enterprise";
export type User = { id: string; full_name: string; email: string; plan: Plan; subscription_status: string; trial_expires_at: string; storage_limit_gb: number; max_devices: number | null; max_recovery_cases: number | null };
export type Device = { id: string; device_name: string; device_type: string; registration_source: string; brand?: string; model?: string; os_family?: string; os_version?: string; storage_capacity?: string; color?: string; device_image_url?: string; trust_status?: string };
