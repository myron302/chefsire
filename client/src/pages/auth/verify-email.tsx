// client/src/pages/verify-email.tsx
import React, { useState } from 'react';
import { Crown, Mail, CheckCircle2, Sparkles, ArrowRight } from 'lucide-react';
import { useLocation } from 'wouter';
import { authEntryLink } from '@/lib/auth-entry';
import { verificationCheckoutReturn } from '@shared/verification-checkout-return';

/**
 * The address signup left in this tab, or null when there is none or the browser refuses storage. Reading sessionStorage can throw
 * (storage disabled, some private modes), and a missing value is normal after a new tab, a closed tab, or a link from login.
 */
export function storedVerificationEmail(read: () => string | null = () => sessionStorage.getItem("pendingVerificationEmail")): string | null {
  try {
    const value = read()?.trim();
    return value ? value : null;
  } catch {
    return null;
  }
}

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function VerifyEmailPage() {
  const [, setLocation] = useLocation();
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Read once. With no usable stored address the page asks for one, rather than sending the member back to sign up again
  // (GPT, #1536, 2026-12-20 16:36 ET). What they type stays in this component: it is never put in the address bar or stored.
  const [stored] = useState(() => storedVerificationEmail());
  const [typed, setTyped] = useState("");
  const search = window.location.search;

  const handleResendEmail = async (event?: React.FormEvent) => {
    event?.preventDefault();
    setProblem(null);
    const email = (stored ?? typed).trim();
    if (!EMAIL_SHAPE.test(email)) {
      setProblem("Enter the email address you signed up with.");
      return;
    }
    setResending(true);
    try {
      const response = await fetch('/api/auth/resend-verification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, checkoutReturn: verificationCheckoutReturn(new URLSearchParams(search).get('next')) }),
      });

      if (response.status === 429) {
        setProblem("Too many requests. Please wait a few minutes and try again.");
        return;
      }
      if (!response.ok) {
        setProblem("We couldn't send that just now. Please try again.");
        return;
      }

      setResent(true);
      setTimeout(() => setResent(false), 5000);
    } catch {
      setProblem("We couldn't send that just now. Check your connection and try again.");
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-purple-900 via-red-800 to-orange-600 py-12 px-4 sm:px-6 lg:px-8 relative overflow-hidden">
      {/* Animated Background Elements */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute -top-40 -right-32 w-80 h-80 bg-yellow-400 rounded-full mix-blend-multiply filter blur-xl opacity-20 animate-pulse"></div>
        <div className="absolute -bottom-40 -left-32 w-80 h-80 bg-green-400 rounded-full mix-blend-multiply filter blur-xl opacity-20 animate-pulse delay-75"></div>
        <div className="absolute top-40 left-1/2 w-80 h-80 bg-purple-400 rounded-full mix-blend-multiply filter blur-xl opacity-20 animate-pulse delay-150"></div>

        {/* Floating crowns */}
        <div className="absolute top-20 left-20 animate-bounce">
          <Crown className="w-8 h-8 text-yellow-300 opacity-40" />
        </div>
        <div className="absolute bottom-20 right-20 animate-bounce delay-100">
          <Crown className="w-6 h-6 text-yellow-200 opacity-40" />
        </div>
        <div className="absolute top-1/2 right-40 animate-bounce delay-200">
          <Sparkles className="w-4 h-4 text-white opacity-30" />
        </div>
      </div>

      <div className="max-w-md w-full space-y-8 relative z-10">
        {/* Royal Header */}
        <div className="text-center">
          <div className="flex justify-center items-center mb-6">
            <div className="relative">
              <div className="w-24 h-24 bg-gradient-to-br from-yellow-400 to-yellow-600 rounded-full flex items-center justify-center shadow-2xl border-4 border-yellow-300 animate-pulse">
                <Mail className="w-12 h-12 text-white" />
              </div>
              <div className="absolute -top-2 -right-2 w-8 h-8 bg-green-500 rounded-full flex items-center justify-center border-2 border-white">
                <CheckCircle2 className="w-5 h-5 text-white" />
              </div>
            </div>
          </div>

          <h1 className="text-4xl font-bold bg-gradient-to-r from-yellow-300 to-orange-300 bg-clip-text text-transparent mb-2">
            Check Your Royal Decree!
          </h1>
          <p className="text-yellow-100 text-lg">Your throne awaits verification</p>
        </div>

        {/* Main Card */}
        <div className="bg-white/10 backdrop-blur-lg rounded-3xl shadow-2xl border border-white/20 p-8">
          <div className="space-y-6">
            {/* Success Icon */}
            <div className="flex justify-center">
              <div className="w-16 h-16 bg-green-500/20 rounded-full flex items-center justify-center border-2 border-green-400">
                <Crown className="w-8 h-8 text-green-400" />
              </div>
            </div>

            {/* Message */}
            <div className="text-center space-y-3">
              <h2 className="text-2xl font-bold text-white">Check your email</h2>
              <p className="text-yellow-100 text-base">
                If verification is needed, look for a link in your inbox or spam folder.
              </p>
            </div>

            {/* Instructions */}
            <div className="bg-white/10 rounded-2xl p-6 border border-yellow-300/30 space-y-4">
              <div className="flex items-start space-x-3">
                <div className="flex-shrink-0 w-6 h-6 bg-yellow-400 rounded-full flex items-center justify-center text-purple-900 font-bold text-sm">
                  1
                </div>
                <p className="text-yellow-100 text-sm">
                  Check your email inbox (and spam folder just in case)
                </p>
              </div>
              <div className="flex items-start space-x-3">
                <div className="flex-shrink-0 w-6 h-6 bg-yellow-400 rounded-full flex items-center justify-center text-purple-900 font-bold text-sm">
                  2
                </div>
                <p className="text-yellow-100 text-sm">
                  Open the link in the email and choose your password
                </p>
              </div>
              <div className="flex items-start space-x-3">
                <div className="flex-shrink-0 w-6 h-6 bg-yellow-400 rounded-full flex items-center justify-center text-purple-900 font-bold text-sm">
                  3
                </div>
                <p className="text-yellow-100 text-sm">
                  Return to login and claim your throne!
                </p>
              </div>
            </div>

            {/* Resend Email */}
            {resent && (
              <div role="status" className="bg-green-500/20 border border-green-400 rounded-2xl p-4 flex items-center space-x-3" data-testid="text-resend-sent">
                <CheckCircle2 className="w-5 h-5 text-green-400 flex-shrink-0" />
                <p className="text-green-300 text-sm">If verification is needed, look for a link in your inbox or spam folder.</p>
              </div>
            )}

            <form className="text-center space-y-4" onSubmit={handleResendEmail} noValidate>
              <p className="text-yellow-200 text-sm">Didn't receive the email?</p>
              {!stored && (
                <div className="text-left">
                  <label htmlFor="resend-email" className="block text-yellow-100 text-sm mb-1">
                    Email address you signed up with
                  </label>
                  <input
                    id="resend-email"
                    type="email"
                    name="email"
                    autoComplete="email"
                    required
                    maxLength={255}
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                    className="block w-full box-border px-4 py-3 bg-white/20 border border-yellow-300/50 rounded-2xl text-white placeholder-yellow-100/60 focus:outline-none focus:ring-2 focus:ring-yellow-400"
                    placeholder="you@example.com"
                    data-testid="input-resend-email"
                  />
                </div>
              )}
              {problem && (
                <p role="alert" className="text-sm text-red-200" data-testid="text-resend-problem">{problem}</p>
              )}
              <button
                type="submit"
                disabled={resending || resent}
                className="inline-flex items-center justify-center px-6 py-3 border border-yellow-400 text-yellow-100 rounded-2xl hover:bg-yellow-400/20 transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed"
                data-testid="button-resend-email"
              >
                {resending ? (
                  <>
                    <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-yellow-100 mr-2"></div>
                    Sending...
                  </>
                ) : (
                  <>
                    <Mail className="w-4 h-4 mr-2" />
                    Resend Email
                  </>
                )}
              </button>
            </form>

            {/* Important Note */}
            <div className="bg-orange-500/20 border border-orange-400 rounded-2xl p-4">
              <p className="text-orange-200 text-xs text-center">
                ⚠️ You must verify your email before you can log in to your account. The link expires in 30 minutes.
              </p>
            </div>

            {/* Go to Login */}
            <button
              onClick={() => setLocation(authEntryLink("/login", search))}
              className="w-full flex items-center justify-center gap-2 px-6 py-3 bg-gradient-to-r from-yellow-400 to-orange-400 hover:from-yellow-300 hover:to-orange-300 text-purple-900 font-bold rounded-2xl transition-all duration-200 shadow-lg hover:shadow-xl"
            >
              Already Verified? Enter Your Castle
              <ArrowRight className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Footer */}
        <div className="text-center">
          <p className="text-yellow-200/70 text-xs">
            Need help?{' '}
            <a href="/contact" className="text-yellow-300 hover:text-yellow-200 underline">
              Contact our Royal Support
            </a>
          </p>
        </div>
      </div>
    </div>
  );
}
