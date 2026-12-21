"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import {
  ShieldCheck,
  Lock,
  Mail,
  ArrowRight,
  Building,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";
import { withBasePath } from "@/lib/basePath";

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ text: string; type: "success" | "error" } | null>(null);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setLoading(true);

    try {
      const res = await fetch(withBasePath("/api/auth/login"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });

      const data = await res.json();
      if (!res.ok) {
        setMessage({ text: data.error || "Invalid email or password.", type: "error" });
      } else {
        setMessage({ text: "Signed in successfully. Redirecting...", type: "success" });
        setTimeout(() => {
          router.push("/");
          router.refresh();
        }, 400);
      }
    } catch (err: any) {
      setMessage({ text: err.message || "Network error.", type: "error" });
    } finally {
      setLoading(false);
    }
  };

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setLoading(true);

    try {
      const res = await fetch(withBasePath("/api/auth/register"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, companyName }),
      });

      const data = await res.json();
      if (!res.ok) {
        setMessage({ text: data.error || "Registration failed.", type: "error" });
      } else {
        setMessage({ text: "Account created and signed in! Redirecting...", type: "success" });
        setTimeout(() => {
          router.push("/");
          router.refresh();
        }, 400);
      }
    } catch (err: any) {
      setMessage({ text: err.message || "Network error.", type: "error" });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#fdfdf9] flex flex-col justify-center items-center p-4">
      <div className="w-full max-w-md space-y-6">
        {/* Brand Header */}
        <div className="text-center space-y-2">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-[#2f5c40] text-white shadow-md mb-1">
            <ShieldCheck className="w-8 h-8" />
          </div>
          <h1 className="text-2xl font-black tracking-tight text-[#1a1d17]">CS AGIL FINANCE</h1>
          <p className="text-xs text-[#78897d] font-medium">
            Financial Ledger & Brazilian Fiscal Suite &bull; User & Accountant Access
          </p>
        </div>

        {/* Auth Box */}
        <div className="bg-white p-7 rounded-3xl border border-[#bfcbbd]/70 shadow-sm space-y-5">
          {/* Tabs */}
          <div className="flex bg-[#f6f8df] p-1 rounded-xl border border-[#bfcbbd]/60 text-xs font-bold">
            <button
              type="button"
              onClick={() => {
                setMode("signin");
                setMessage(null);
              }}
              className={`flex-1 py-1.5 rounded-lg transition-all ${
                mode === "signin"
                  ? "bg-[#2f5c40] text-white shadow-2xs"
                  : "text-[#495a4f] hover:text-[#11140e]"
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("signup");
                setMessage(null);
              }}
              className={`flex-1 py-1.5 rounded-lg transition-all ${
                mode === "signup"
                  ? "bg-[#2f5c40] text-white shadow-2xs"
                  : "text-[#495a4f] hover:text-[#11140e]"
              }`}
            >
              Register
            </button>
          </div>

          {/* Sign In Form */}
          {mode === "signin" && (
            <form onSubmit={handleSignIn} className="space-y-4 text-xs">
              <div>
                <label className="block text-[11px] font-bold text-[#495a4f] uppercase mb-1">
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-[#78897d] absolute left-3 top-2.5" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="user@company.com or contador@office.com"
                    className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold text-xs shadow-2xs focus:border-[#2f5c40] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-[#495a4f] uppercase mb-1">
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#78897d] absolute left-3 top-2.5" />
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;"
                    className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold text-xs shadow-2xs focus:border-[#2f5c40] focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 bg-[#2f5c40] text-white rounded-xl font-bold text-xs hover:bg-[#1f3e2b] transition-colors shadow-2xs disabled:opacity-50 flex items-center justify-center gap-1.5"
              >
                <span>{loading ? "Signing in..." : "Sign In to CS Agil"}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          )}

          {/* Register Form */}
          {mode === "signup" && (
            <form onSubmit={handleSignUp} className="space-y-4 text-xs">
              <div>
                <label className="block text-[11px] font-bold text-[#495a4f] uppercase mb-1">
                  Company / Organization Name
                </label>
                <div className="relative">
                  <Building className="w-4 h-4 text-[#78897d] absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    placeholder="My Company LTDA (optional if invited)"
                    className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold text-xs shadow-2xs focus:border-[#2f5c40] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-[#495a4f] uppercase mb-1">
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-[#78897d] absolute left-3 top-2.5" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="user@company.com or contador@office.com"
                    className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold text-xs shadow-2xs focus:border-[#2f5c40] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-[#495a4f] uppercase mb-1">
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#78897d] absolute left-3 top-2.5" />
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#9cb19e] bg-white text-[#11140e] font-semibold text-xs shadow-2xs focus:border-[#2f5c40] focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 bg-[#2f5c40] text-white rounded-xl font-bold text-xs hover:bg-[#1f3e2b] transition-colors shadow-2xs disabled:opacity-50 flex items-center justify-center gap-1.5"
              >
                <span>{loading ? "Creating account..." : "Create Account & Enter"}</span>
                <ArrowRight className="w-4 h-4" />
              </button>

              <p className="text-[11px] text-[#78897d] text-center">
                Invited users & accountants automatically connect to their assigned workspace upon registration.
              </p>
            </form>
          )}

          {/* Feedback Messages */}
          {message && (
            <div
              className={`p-3 rounded-xl text-xs font-semibold flex items-center gap-2 ${
                message.type === "success"
                  ? "bg-emerald-50 text-emerald-900 border border-emerald-300"
                  : "bg-rose-50 text-rose-900 border border-rose-300"
              }`}
            >
              {message.type === "success" ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              )}
              <span>{message.text}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
