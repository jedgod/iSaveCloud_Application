"use client";

import React, { useEffect, useState } from "react";

type UserRole = "admin" | "user";

type AuthUser = {
  id: number;
  name: string;
  email: string;
  role: UserRole;
};

type LoginPayload = {
  user: AuthUser;
  token: string;
  expiresAt?: string;
};

const API_PORT = 3800;
const DASHBOARD_HASH = "#/dashboard";

function getApiBaseUrl(): string {
  const host = (globalThis as { location?: { hostname?: string } }).location?.hostname || "localhost";
  return `http://${host}:${API_PORT}`;
}

type IconProps = {
  size?: number;
  className?: string;
};

function IconBase({
  size = 24,
  className,
  children,
}: React.PropsWithChildren<IconProps>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

function Cloud(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M20 17.58A5 5 0 0 0 18 8h-1.26A8 8 0 1 0 4 16.25" />
      <path d="M8 16h11a3 3 0 0 1 0 6H8a3 3 0 0 1 0-6z" />
    </IconBase>
  );
}

function Lock(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </IconBase>
  );
}

function ShieldCheck(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <path d="m9 12 2 2 4-4" />
    </IconBase>
  );
}

function Search(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </IconBase>
  );
}

function Database(props: IconProps) {
  return (
    <IconBase {...props}>
      <ellipse cx="12" cy="5" rx="8" ry="3" />
      <path d="M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5" />
      <path d="M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" />
    </IconBase>
  );
}

function Globe(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="10" />
      <path d="M2 12h20" />
      <path d="M12 2a15.3 15.3 0 0 1 0 20" />
      <path d="M12 2a15.3 15.3 0 0 0 0 20" />
    </IconBase>
  );
}

function Eye(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z" />
      <circle cx="12" cy="12" r="3" />
    </IconBase>
  );
}

function EyeOff(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M3 3l18 18" />
      <path d="M10.6 10.7a3 3 0 0 0 4.2 4.2" />
      <path d="M9.4 5.2A10.7 10.7 0 0 1 12 5c6.5 0 10 7 10 7a17.8 17.8 0 0 1-2.2 3.2" />
      <path d="M6.6 6.6C3.9 8.3 2 12 2 12s3.5 7 10 7a9.8 9.8 0 0 0 5.4-1.6" />
    </IconBase>
  );
}

function Fingerprint(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 12a4 4 0 0 0-4 4v2" />
      <path d="M12 8a8 8 0 0 0-8 8v1" />
      <path d="M12 4a12 12 0 0 0-12 12" />
      <path d="M12 12a4 4 0 0 1 4 4v2" />
      <path d="M12 8a8 8 0 0 1 8 8v1" />
    </IconBase>
  );
}

function MonitorSmartphone(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="2" y="4" width="14" height="10" rx="2" />
      <rect x="18" y="8" width="4" height="10" rx="1" />
      <path d="M6 20h6" />
    </IconBase>
  );
}

function Moon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z" />
    </IconBase>
  );
}

function Sun(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2" />
      <path d="M12 20v2" />
      <path d="m4.9 4.9 1.4 1.4" />
      <path d="m17.7 17.7 1.4 1.4" />
      <path d="M2 12h2" />
      <path d="M20 12h2" />
      <path d="m4.9 19.1 1.4-1.4" />
      <path d="m17.7 6.3 1.4-1.4" />
    </IconBase>
  );
}

function CheckCircle2(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="10" />
      <path d="m9 12 2 2 4-4" />
    </IconBase>
  );
}

function KeyRound(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="7" cy="15" r="4" />
      <path d="M11 15h10" />
      <path d="M18 15v3" />
      <path d="M21 15v2" />
    </IconBase>
  );
}

function FileText(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
      <path d="M8 13h8" />
      <path d="M8 17h8" />
    </IconBase>
  );
}

function HelpCircle(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="10" />
      <path d="M9.1 9a3 3 0 0 1 5.2 2c0 2-2.3 2.5-2.3 4" />
      <path d="M12 17h.01" />
    </IconBase>
  );
}

function Spinner(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M21 12a9 9 0 1 1-6.2-8.6" />
    </IconBase>
  );
}

export default function LoginPage() {
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [mode, setMode] = useState<"login" | "register">("login");
  const [viewMode, setViewMode] = useState<"auth" | "dashboard">("auth");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [authSuccess, setAuthSuccess] = useState("");

  useEffect(() => {
    const syncViewFromHash = () => {
      const hash = (globalThis as { location?: { hash?: string } }).location?.hash || "";
      setViewMode(hash === DASHBOARD_HASH ? "dashboard" : "auth");
    };

    syncViewFromHash();

    const g = globalThis as {
      addEventListener?: (event: string, listener: () => void) => void;
      removeEventListener?: (event: string, listener: () => void) => void;
    };

    g.addEventListener?.("hashchange", syncViewFromHash);

    return () => {
      g.removeEventListener?.("hashchange", syncViewFromHash);
    };
  }, []);

  const navigateToDashboard = () => {
    const locationRef = (globalThis as { location?: { hash?: string } }).location;
    if (locationRef) {
      locationRef.hash = DASHBOARD_HASH;
    }
    setViewMode("dashboard");
  };

  const navigateToAuth = () => {
    const locationRef = (globalThis as { location?: { hash?: string } }).location;
    if (locationRef) {
      locationRef.hash = "";
    }
    setViewMode("auth");
  };

  const handleLogout = () => {
    globalThis.localStorage?.removeItem("isavecloud_session");
    setAuthSuccess("");
    setAuthError("");
    setPassword("");
    navigateToAuth();
  };

  const handleAuthSubmit = async () => {
    if (isSubmitting) {
      return;
    }

    setAuthError("");
    setAuthSuccess("");

    if (mode === "register" && !fullName.trim()) {
      setAuthError("Full name is required.");
      return;
    }

    if (!email.trim() || !password.trim()) {
      setAuthError("Email and password are required.");
      return;
    }

    setIsSubmitting(true);

    try {
      const endpoint = mode === "register" ? "/api/auth/register" : "/api/auth/login";
      const response = await fetch(`${getApiBaseUrl()}${endpoint}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: fullName.trim(),
          email: email.trim(),
          password,
        }),
      });

      const payload = (await response.json()) as LoginPayload | { error?: string };

      if (!response.ok || !("token" in payload)) {
        const message = "error" in payload && payload.error ? payload.error : "Authentication failed";
        throw new Error(message);
      }

      globalThis.localStorage?.setItem(
        "isavecloud_session",
        JSON.stringify({ token: payload.token, user: payload.user })
      );

      if (mode === "register") {
        setAuthSuccess("Account created successfully. You are now signed in.");
      } else {
        setAuthSuccess("Signed in successfully.");
      }

      navigateToDashboard();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Network error";
      setAuthError(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (viewMode === "dashboard") {
    return (
      <main className="min-h-screen bg-slate-50 p-8 text-slate-900">
        <div className="mx-auto max-w-5xl rounded-3xl border bg-white p-8 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-3xl font-black">Dashboard</h1>
              <p className="mt-1 text-slate-600">You are signed in to iSaveCloud.</p>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="rounded-xl border px-4 py-2 font-bold text-slate-700 transition-colors hover:bg-slate-50"
            >
              Log out
            </button>
          </div>

          <div className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="rounded-2xl border p-4">
              <p className="text-sm text-slate-500">Storage Used</p>
              <p className="mt-1 text-2xl font-black">1.8 GB</p>
            </div>
            <div className="rounded-2xl border p-4">
              <p className="text-sm text-slate-500">Connected Clouds</p>
              <p className="mt-1 text-2xl font-black">3</p>
            </div>
            <div className="rounded-2xl border p-4">
              <p className="text-sm text-slate-500">Security Score</p>
              <p className="mt-1 text-2xl font-black">98%</p>
            </div>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen overflow-y-auto bg-white text-slate-900">
      <style>
        {`@keyframes floatShield { 0%,100% { transform: translateY(0px);} 50% { transform: translateY(-10px);} }
          @keyframes pulseRing { 0% { transform: scale(0.92); opacity: .55;} 100% { transform: scale(1.08); opacity: .1;} }
        `}
      </style>

      <div className="flex min-h-screen flex-col">
        <section className="flex-1">
          <div className="grid min-h-[calc(100vh-64px)] lg:grid-cols-[0.93fr_1.07fr]">
            <section className="relative overflow-hidden border-r border-blue-100 bg-gradient-to-br from-blue-50 via-slate-50 to-blue-100 px-10 py-4">
              <div className="relative z-10 flex h-full flex-col">
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-14 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-lg">
                    <Cloud size={24} />
                  </div>
                  <h1 className="text-4xl font-black tracking-tight">
                    <span className="text-blue-600">iSave</span>Cloud
                  </h1>
                </div>

                <div className="mt-5 inline-flex items-center gap-2 rounded-xl border border-blue-200 bg-white/80 px-4 py-1.5 text-sm font-semibold text-blue-700 shadow-sm">
                  <ShieldCheck size={16} />
                  All Your Clouds. One Secure Home.
                </div>

                <h2 className="mt-3 text-5xl font-black leading-[0.93] tracking-tight">
                  Secure Cloud <br />
                  <span className="text-blue-600">Intelligence</span>
                </h2>

                <p className="mt-2 max-w-xl text-[15px] leading-6 text-slate-700">
                  Store, protect, and manage your files across Google Drive, Dropbox,
                  iCloud and more with enterprise-grade security and AI power.
                </p>

                <div className="mt-3 space-y-2">
                  <Feature
                    icon={<ShieldCheck />}
                    title="End-to-End Encryption"
                    text="Military-grade AES-256 encryption"
                  />
                  <Feature
                    icon={<KeyRound />}
                    title="Zero Trust Security"
                    text="Continuous verification. Always protected."
                  />
                  <Feature
                    icon={<Search />}
                    title="AI-Powered Organization"
                    text="Smart search, auto-tagging, insights"
                  />
                  <Feature
                    icon={<Cloud />}
                    title="Multi-Cloud Integration"
                    text="Google Drive, Dropbox, iCloud and more"
                  />
                  <Feature
                    icon={<Lock />}
                    title="Secure Vault"
                    text="Encrypt sensitive files and IDs"
                  />
                </div>

                <HeroCloudNetwork />

                <div className="mt-2.5 rounded-3xl border border-white/70 bg-white/80 p-3 shadow-xl backdrop-blur">
                  <p className="text-center text-sm font-medium text-slate-700">
                    Trusted by thousands of individuals and enterprises worldwide
                  </p>

                  <div className="mt-2 grid grid-cols-[repeat(4,minmax(120px,1fr))] gap-1.5 text-center text-sm font-bold text-slate-700">
                    <TrustBadge label="SOC 2" sub="TYPE II" />
                    <TrustBadge label="GDPR" sub="COMPLIANT" />
                    <TrustBadge label="ISO 27001" sub="CERTIFIED" />
                    <TrustBadge label="HIPAA" sub="READY" />
                  </div>
                </div>
              </div>
            </section>

            <section className="relative min-h-0 overflow-hidden px-8 py-4 lg:px-10">
              <div className="mb-3 flex flex-wrap justify-end gap-3">
                <button aria-label="Toggle theme" title="Toggle theme" className="rounded-xl border px-4 py-2.5 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md focus:outline-none focus:ring-4 focus:ring-blue-200" type="button">
                  <span className="flex items-center gap-2"><Sun size={16} /><Moon size={16} className="text-blue-600" /></span>
                </button>

                <button className="rounded-xl border px-4 py-2.5 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md focus:outline-none focus:ring-4 focus:ring-blue-200" type="button">
                  <span className="flex items-center gap-2"><Globe size={16} />English</span>
                </button>
              </div>

              <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,580px)_232px] xl:justify-center">
                <div className="mx-auto w-full max-w-[580px] rounded-3xl border bg-white p-5 shadow-sm">
                  <h2 className="text-4xl font-black leading-tight tracking-tight">
                    {mode === "login" ? "Welcome Back" : "Create Account"}
                  </h2>
                  <p className="mt-1 text-[15px] text-slate-600">
                    {mode === "login"
                      ? "Sign in to your iSaveCloud account"
                      : "Register your iSaveCloud account"}
                  </p>

                  <form
                    className="mt-3.5 space-y-2.5"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleAuthSubmit();
                    }}
                  >
                    {mode === "register" ? (
                      <div>
                        <label className="text-sm font-bold text-slate-900">Full Name</label>
                        <div className="mt-1.5 flex items-center gap-3 rounded-xl border px-4 py-2 focus-within:ring-4 focus-within:ring-blue-200">
                          <FileText size={18} className="text-slate-500" />
                          <input
                            className="w-full rounded-md bg-transparent outline-none"
                            placeholder="Jane Doe"
                            type="text"
                            value={fullName}
                            onChange={(e) => setFullName((e as React.ChangeEvent<HTMLInputElement>).currentTarget.value)}
                          />
                        </div>
                      </div>
                    ) : null}

                    <div>
                      <label className="text-sm font-bold text-slate-900">Email Address</label>
                      <div className="mt-1.5 flex items-center gap-3 rounded-xl border px-4 py-2 focus-within:ring-4 focus-within:ring-blue-200">
                        <FileText size={18} className="text-slate-500" />
                        <input
                          className="w-full rounded-md bg-transparent outline-none"
                          placeholder="user@email.com"
                          type="email"
                          value={email}
                          onChange={(e) => setEmail((e as React.ChangeEvent<HTMLInputElement>).currentTarget.value)}
                        />
                      </div>
                    </div>

                    <div>
                      <label className="text-sm font-bold text-slate-900">Password</label>
                      <div className="mt-1.5 flex items-center gap-3 rounded-xl border px-4 py-2 focus-within:ring-4 focus-within:ring-blue-200">
                        <Lock size={18} className="text-slate-500" />
                        <input
                          className="w-full rounded-md bg-transparent outline-none"
                          placeholder="............."
                          type={showPassword ? "text" : "password"}
                          value={password}
                          onChange={(e) => setPassword((e as React.ChangeEvent<HTMLInputElement>).currentTarget.value)}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword(!showPassword)}
                          className="rounded-md p-1 text-slate-500 transition-colors hover:text-blue-600 focus:outline-none focus:ring-4 focus:ring-blue-200"
                          aria-label={showPassword ? "Hide password" : "Show password"}
                        >
                          {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-sm">
                      <label className="flex items-center gap-2">
                        <input type="checkbox" className="h-4 w-4 rounded border-slate-300" />
                        Remember me
                      </label>
                      <a className="font-semibold text-blue-600 hover:underline" href="#">
                        Forgot Password?
                      </a>
                    </div>

                    <button
                      type="submit"
                      disabled={isSubmitting}
                      className="flex w-full items-center justify-center gap-3 rounded-xl bg-blue-600 py-2.5 font-bold text-white shadow-lg transition-all duration-200 hover:scale-[1.02] hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-75 focus:outline-none focus:ring-4 focus:ring-blue-200"
                    >
                      {isSubmitting ? <Spinner size={18} className="animate-spin" /> : <Lock size={18} />}
                      {isSubmitting
                        ? mode === "login"
                          ? "Signing in..."
                          : "Creating account..."
                        : mode === "login"
                          ? "Sign In"
                          : "Create Account"}
                    </button>

                    {authError ? (
                      <p className="text-sm font-semibold text-red-600">{authError}</p>
                    ) : null}
                    {authSuccess ? (
                      <p className="text-sm font-semibold text-emerald-600">{authSuccess}</p>
                    ) : null}
                  </form>

                  <div className="my-3.5 flex items-center gap-4 text-sm text-slate-500">
                    <div className="h-px flex-1 bg-slate-200" />
                    or continue with
                    <div className="h-px flex-1 bg-slate-200" />
                  </div>

                  <div className="grid grid-cols-3 gap-3">
                    <Social label="Google" logo="G" />
                    <Social label="Apple" logo="A" />
                    <Social label="Microsoft" logo="M" />
                  </div>

                  <button className="mt-1.5 flex w-full items-center justify-center gap-3 rounded-xl border py-2 font-bold transition-all duration-200 hover:scale-[1.02] hover:bg-slate-50 focus:outline-none focus:ring-4 focus:ring-blue-200" type="button">
                    <KeyRound size={18} />
                    Sign in with Passkey
                  </button>

                  <button className="mt-1.5 flex w-full items-center justify-center gap-3 rounded-xl border border-blue-200 bg-blue-50 py-2 font-bold text-blue-700 transition-all duration-200 hover:scale-[1.02] hover:bg-blue-100 focus:outline-none focus:ring-4 focus:ring-blue-200" type="button">
                    <Fingerprint size={20} />
                    Use Face ID / Touch ID
                  </button>

                  <p className="mt-2.5 text-center text-sm text-slate-600">
                    {mode === "login" ? "Don't have an account? " : "Already have an account? "}
                    <button
                      type="button"
                      onClick={() => {
                        setMode(mode === "login" ? "register" : "login");
                        setAuthError("");
                        setAuthSuccess("");
                      }}
                      className="font-bold text-blue-600 hover:underline"
                    >
                      {mode === "login" ? "Create Account" : "Sign In"}
                    </button>
                  </p>
                </div>

                <aside className="space-y-2.5">
                  <SideCard
                    icon={<ShieldCheck />}
                    title="Secure Access"
                    text="Advanced encryption and zero-knowledge architecture"
                  />
                  <SideCard
                    icon={<Search />}
                    title="AI Smart Search"
                    text="Find anything instantly with AI-powered search"
                  />
                  <SideCard
                    icon={<Database />}
                    title="All Your Clouds"
                    text="Connect and manage multiple cloud accounts"
                  />
                  <SideCard
                    icon={<Cloud />}
                    title="Access Anywhere"
                    text="Web, desktop, and mobile. Always in sync."
                  />

                  <div className="rounded-3xl border bg-white p-4 shadow-sm">
                    <h3 className="text-lg font-black text-blue-700">New to iSaveCloud?</h3>
                    <p className="mt-2 text-sm text-slate-600">Create an account and get</p>

                    <div className="mt-2 space-y-1.5 text-sm font-medium">
                      {[
                        "5GB Free Storage",
                        "Secure Vault",
                        "AI File Management",
                        "Cross-Platform Access",
                      ].map((item) => (
                        <div key={item} className="flex items-center gap-2">
                          <CheckCircle2 size={16} className="text-green-600" />
                          {item}
                        </div>
                      ))}
                    </div>

                    <a
                      href="#"
                      onClick={(e) => {
                        e.preventDefault();
                        setMode("register");
                        setAuthError("");
                        setAuthSuccess("");
                      }}
                      className="mt-3 block rounded-xl border border-blue-600 py-2.5 text-center font-bold text-blue-700 transition-all duration-200 hover:bg-blue-50"
                    >
                      Create Free Account
                    </a>
                  </div>
                </aside>
              </div>

              <div className="mt-3 grid grid-cols-4 gap-2">
                <BottomStat icon={<ShieldCheck />} title="Multi-Factor Authentication" />
                <BottomStat icon={<MonitorSmartphone />} title="Device Protection" />
                <BottomStat icon={<Lock />} title="Encrypted Transmission" />
                <BottomStat icon={<Eye />} title="24/7 Security Monitoring" />
              </div>
            </section>
          </div>
        </section>

        <footer className="border-t border-slate-800 bg-slate-950 text-slate-200">
          <div className="flex min-h-[64px] flex-wrap items-center justify-between gap-4 px-10 py-2.5">
            <div className="flex items-center gap-3 text-blue-300">
              <ShieldCheck size={20} />
              <div>
                <p className="text-sm font-bold text-white">Your data is yours. We protect it.</p>
                <p className="text-xs text-slate-400">iSaveCloud never sells your data. Ever.</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-6 text-sm text-slate-300">
              <a href="#" className="hover:text-white">Security</a>
              <a href="#" className="hover:text-white">Privacy</a>
              <a href="#" className="hover:text-white">Terms</a>
              <a href="#" className="hover:text-white">Help Center</a>
            </div>
            <p className="text-sm text-slate-400">Copyright 2024 iSaveCloud. All rights reserved.</p>
          </div>
        </footer>
      </div>
    </main>
  );
}

function HeroCloudNetwork() {
  const barHeights = ["h-10", "h-14", "h-9", "h-16", "h-12"];

  return (
    <div className="relative mt-3 h-[150px] rounded-3xl border border-blue-100 bg-gradient-to-b from-white/40 to-blue-100/55 p-2.5">
      <div className="absolute left-1/2 top-1/2 h-24 w-24 -translate-x-1/2 -translate-y-1/2 rounded-full bg-blue-500/15 animate-[pulseRing_2.6s_ease-in-out_infinite]" />
      <div
        className="absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-blue-600 p-3 text-white shadow-2xl animate-[floatShield_4s_ease-in-out_infinite]"
      >
        <ShieldCheck size={28} />
      </div>

      <svg className="absolute inset-0 h-full w-full" viewBox="0 0 600 300" aria-hidden="true">
        <path d="M300 150 L160 70" stroke="#93c5fd" strokeWidth="2" strokeDasharray="6 6" />
        <path d="M300 150 L440 70" stroke="#93c5fd" strokeWidth="2" strokeDasharray="6 6" />
        <path d="M300 150 L130 230" stroke="#93c5fd" strokeWidth="2" strokeDasharray="6 6" />
        <path d="M300 150 L470 230" stroke="#93c5fd" strokeWidth="2" strokeDasharray="6 6" />
        <path d="M300 150 L300 45" stroke="#93c5fd" strokeWidth="2" strokeDasharray="6 6" />
      </svg>

      <CloudNode className="left-5 top-5" label="Google Drive" icon="G" />
      <CloudNode className="right-5 top-5" label="Dropbox" icon="D" />
      <CloudNode className="left-2 bottom-6" label="OneDrive" icon="O" />
      <CloudNode className="right-2 bottom-6" label="iCloud" icon="I" />
      <CloudNode className="left-1/2 top-1 -translate-x-1/2" label="Storage" icon="S" />

      <div className="absolute bottom-2 left-1/2 flex w-[80%] -translate-x-1/2 items-end gap-1.5">
        {barHeights.map((heightClass, idx) => (
          <div key={idx} className={`w-full rounded-md bg-blue-500/25 ${heightClass}`} />
        ))}
      </div>
    </div>
  );
}

function CloudNode({ className, label, icon }: { className: string; label: string; icon: string }) {
  return (
    <div className={`absolute ${className} rounded-xl border border-blue-200 bg-white/95 px-2 py-1 shadow-sm`}>
      <div className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-700">
        <span className="flex h-4 w-4 items-center justify-center rounded-full bg-blue-100 text-[8px] font-black text-blue-700">{icon}</span>
        {label}
      </div>
    </div>
  );
}

function Feature({
  icon,
  title,
  text,
}: {
  icon: React.ReactNode;
  title: string;
  text: string;
}) {
  return (
    <div className="flex items-start gap-3.5">
      <div className="flex h-10 w-10 items-center justify-center rounded-xl border bg-white text-blue-600 shadow-sm">
        {icon}
      </div>
      <div>
        <h3 className="text-sm font-extrabold leading-tight">{title}</h3>
        <p className="text-xs text-slate-600">{text}</p>
      </div>
    </div>
  );
}

function TrustBadge({ label, sub }: { label: string; sub: string }) {
  return (
    <div className="rounded-xl bg-white p-4 shadow-sm">
      <ShieldCheck className="mx-auto mb-1.5 text-blue-600" size={18} />
      <p className="text-[13px] font-extrabold">{label}</p>
      <p className="text-[11px] text-slate-500">{sub}</p>
    </div>
  );
}

function Social({ label, logo }: { label: string; logo: string }) {
  return (
    <button
      className="flex items-center justify-center gap-2 rounded-xl border py-3 font-bold shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:bg-slate-50 focus:outline-none focus:ring-4 focus:ring-blue-200"
      type="button"
    >
      <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-100 text-[11px] font-black text-slate-700">
        {logo}
      </span>
      {label}
    </button>
  );
}

function SideCard({
  icon,
  title,
  text,
}: {
  icon: React.ReactNode;
  title: string;
  text: string;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md">
      <div className="flex gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-blue-200 bg-white text-blue-600">
          {icon}
        </div>
        <div>
          <h3 className="text-sm font-extrabold">{title}</h3>
          <p className="mt-1 text-xs leading-5 text-slate-600">{text}</p>
        </div>
      </div>
    </div>
  );
}

function BottomStat({
  icon,
  title,
}: {
  icon: React.ReactNode;
  title: string;
}) {
  return (
    <div className="flex items-center gap-2.5 rounded-xl border bg-white px-3 py-2 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md">
      <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-200 text-blue-600">
        {icon}
      </div>
      <p className="text-xs font-bold leading-4">{title}</p>
    </div>
  );
}
