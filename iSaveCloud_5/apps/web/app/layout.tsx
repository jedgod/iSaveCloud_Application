import "./globals.css";
import { Providers } from "./providers";
export const metadata = { title: "iSaveCloud", description: "Secure cloud drive, vault, backup and sharing platform" };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body><Providers>{children}</Providers></body></html>;
}
