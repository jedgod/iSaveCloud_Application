export interface DeviceDto { id: string; nickname: string; platform: "ANDROID" | "IOS" | "OTHER"; status: string; model?: string; }
export interface AuthResponse { accessToken: string; refreshToken: string; user: { id: string; email: string; fullName: string; role: string }; }
