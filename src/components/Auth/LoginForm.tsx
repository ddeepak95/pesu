"use client";

import { useState, useEffect, useRef, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getBaseURL } from "@/lib/get-url";

interface LoginFormProps {
  userType: "teacher" | "student";
  defaultRedirect: string;
}

export default function LoginForm({ userType, defaultRedirect }: LoginFormProps) {
  const { t } = useTranslation();
  const [error, setError] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [emailLoading, setEmailLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const googleEnabled = process.env.NEXT_PUBLIC_USE_LOCAL_SUPABASE !== "true" ||
    process.env.NEXT_PUBLIC_LOCAL_GOOGLE_OAUTH === "true";
  const [showEmailForm, setShowEmailForm] = useState(!googleEnabled);
  const { signIn, signInWithGoogle, user, loading: authLoading } = useAuth();
  const searchParams = useSearchParams();
  const hasRedirected = useRef(false);

  // Get redirect URL from query params
  const redirectUrl = searchParams.get("redirect");
  const code = searchParams.get("code");

  // Handle OAuth callback if code is present
  useEffect(() => {
    if (code && !authLoading) {
      // If there's a code in the URL, redirect to the callback handler
      const finalDestination = redirectUrl
        ? decodeURIComponent(redirectUrl.split("?")[0]) // Remove any query params from redirect
        : defaultRedirect;
      window.location.href = `/api/auth/callback?code=${code}&next=${encodeURIComponent(
        finalDestination
      )}`;
    }
  }, [code, authLoading, redirectUrl, defaultRedirect]);

  // If already logged in, redirect appropriately
  useEffect(() => {
    if (!authLoading && user && !hasRedirected.current && !code) {
      hasRedirected.current = true;
      const destination = redirectUrl
        ? decodeURIComponent(redirectUrl.split("?")[0])
        : defaultRedirect;
      // Use window.location for reliable redirect
      window.location.href = destination;
    }
  }, [user, authLoading, redirectUrl, code, defaultRedirect]);

  const handleGoogleSignIn = async () => {
    setError("");
    setGoogleLoading(true);

    // Use the helper function to get the correct base URL
    // This ensures we use the production URL in production, not localhost
    const baseURL = getBaseURL();
    const destination = redirectUrl
      ? `${baseURL}${decodeURIComponent(redirectUrl).split("?")[0]}` // Remove any query params
      : `${baseURL}${defaultRedirect}`;

    console.log("Initiating Google sign-in with destination:", destination);
    console.log("Base URL:", baseURL);

    const { error } = await signInWithGoogle(destination);

    if (error) {
      console.error("Google sign-in error:", error);
      setError(error.message);
      setGoogleLoading(false);
    }
    // Note: OAuth redirect will happen automatically, so we don't need to handle success case
  };

  const handleEmailSignIn = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setEmailLoading(true);

    const { error: signInError } = await signIn(email.trim(), password);
    if (signInError) {
      setError(signInError.message);
      setEmailLoading(false);
      return;
    }

    // Let the auth effect redirect when `user` becomes available.
    setEmailLoading(false);
  };

  // Show loading while checking auth
  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-4">
        <p className="text-muted-foreground">{t("auth.loading")}</p>
      </div>
    );
  }

  // If already logged in, show redirecting message
  if (user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-4">
        <p className="text-muted-foreground">{t("auth.redirecting")}</p>
      </div>
    );
  }

  const accountTypeLabel = t(`auth.accountTypes.${userType}`);

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-1">
          <CardTitle className="text-2xl font-bold text-center">
            {t("toolName")}
          </CardTitle>
          <CardDescription className="text-center">
            {t("auth.signInToAccount", { accountType: accountTypeLabel })}
          </CardDescription>
          {redirectUrl && (
            <p className="text-sm text-center text-muted-foreground pt-2">
              {t("auth.signInToContinue")}
            </p>
          )}
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            {googleEnabled && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  onClick={handleGoogleSignIn}
                  disabled={googleLoading || emailLoading}
                >
                  <svg className="mr-2 h-4 w-4" viewBox="0 0 24 24">
                    <path
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                      fill="#4285F4"
                    />
                    <path
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                      fill="#34A853"
                    />
                    <path
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                      fill="#FBBC05"
                    />
                    <path
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                      fill="#EA4335"
                    />
                  </svg>
                  {googleLoading
                    ? t("auth.signingIn")
                    : t("auth.continueWithGoogle")}
                </Button>

                <Button
                  type="button"
                  variant="ghost"
                  className="w-full text-sm"
                  onClick={() => setShowEmailForm((prev) => !prev)}
                  disabled={googleLoading}
                >
                  {t("auth.orContinueWithEmail")}
                </Button>
              </>
            )}
            {showEmailForm && (
              <form className="space-y-3" onSubmit={handleEmailSignIn}>
                <div className="space-y-1">
                  <label className="text-sm font-medium" htmlFor="email">
                    {t("auth.email")}
                  </label>
                  <Input
                    id="email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-sm font-medium" htmlFor="password">
                    {t("auth.password")}
                  </label>
                  <Input
                    id="password"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    required
                  />
                </div>
                <Button
                  type="submit"
                  className="w-full"
                  disabled={emailLoading || googleLoading}
                >
                  {emailLoading ? t("auth.signingIn") : t("auth.signIn")}
                </Button>
              </form>
            )}
            {error && (
              <div className="p-3 text-sm rounded-md bg-destructive/10 text-destructive border border-destructive/20">
                {error}
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
