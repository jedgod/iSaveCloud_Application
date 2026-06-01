import { z } from "zod";
export const registerSchema = z.object({ email: z.string().email(), fullName: z.string().min(2), password: z.string().min(8) });
export const deviceSchema = z.object({ nickname: z.string().min(1), platform: z.enum(["ANDROID", "IOS", "OTHER"]), model: z.string().optional() });
