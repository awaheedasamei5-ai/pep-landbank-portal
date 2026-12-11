"use client";

import { useEffect, useState } from "react";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";

import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { safeOperationsReminderFragment } from "@/app/(main)/dashboard/_components/operations-reminder-cue-model";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { takeDailyReportReturn } from "@/lib/palmstead/auth-return";
import { useLiveLogin } from "@/lib/palmstead/use-live-login";

import { GoogleSignIn } from "./google-sign-in";
import { PhoneOtpLogin } from "./phone-otp-login";

const formSchema = z.object({
  email: z.email({ message: "Please enter a valid email address." }),
  password: z.string().min(6, { message: "Password must be at least 6 characters." }),
});

// A real internal deep link shared via SMS/email (e.g. the missed-payment
// staff digest's "Log Payment" link) only works end-to-end if it survives a
// forced sign-in: AuthGate sends an unauthenticated visitor here with
// `?redirect=<intended path>`, and a successful login must send them on to
// that path rather than always falling back to /dashboard/default. Only a
// same-origin relative path is honoured, never an absolute URL, to avoid
// turning this into an open redirect.
function safeRedirectTarget(value: string | null): string {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return "/dashboard/default";
  return value;
}

export function LoginForm() {
  const router = useRouter();
  const redirectTo = safeRedirectTarget(useSearchParams().get("redirect"));
  const [ready, setReady] = useState(false);
  const [usePhone, setUsePhone] = useState(false);
  const { login, isPending } = useLiveLogin();
  useEffect(() => setReady(true), []);
  const disabled = !ready || isPending;
  const phoneEnabled = process.env.NEXT_PUBLIC_PHONE_OTP_ENABLED === "true";
  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      email: "",
      password: "",
    },
  });

  // Real Supabase Auth sign-in (see use-live-login.ts) -- the toast-only
  // stub this form shipped with is gone; a wrong password surfaces
  // GoTrue's own real error message via toast instead of silently
  // "succeeding" against no backend.
  async function onSubmit(data: z.infer<typeof formSchema>) {
    const profile = await login(data.email, data.password);
    if (!profile) {
      toast.error("Couldn't sign in", { description: "Check your email and password and try again." });
      return;
    }
    const dailyReportReturn = takeDailyReportReturn(profile.role);
    const target =
      profile.role !== "manager" && redirectTo.startsWith("/dashboard/pipeline/daily-reports")
        ? "/dashboard/default"
        : redirectTo;
    // A browser navigation preserves this validated fragment exactly once;
    // Next's client router can carry the current hash across the login return.
    const bareTarget = target.split("#", 1)[0];
    const fragment = safeOperationsReminderFragment(bareTarget, window.location.hash);
    if (fragment) {
      window.location.replace(bareTarget + fragment);
      return;
    }
    router.replace(dailyReportReturn ?? target);
  }

  let submitLabel = "Login";
  if (!ready) submitLabel = "Preparing sign-in…";
  else if (isPending) submitLabel = "Signing in…";

  if (usePhone && phoneEnabled) {
    return <PhoneOtpLogin onBack={() => setUsePhone(false)} />;
  }

  return (
    <form
      method="post"
      noValidate
      onSubmit={form.handleSubmit(onSubmit)}
      aria-busy={disabled}
      className="flex flex-col gap-4"
    >
      <FieldGroup className="gap-4">
        <Controller
          control={form.control}
          name="email"
          render={({ field, fieldState }) => (
            <Field className="gap-1.5" data-invalid={fieldState.invalid} data-disabled={disabled}>
              <FieldLabel htmlFor="login-email">Email Address</FieldLabel>
              <Input
                {...field}
                id="login-email"
                type="email"
                placeholder="you@example.com"
                autoComplete="email"
                disabled={disabled}
                aria-invalid={fieldState.invalid}
              />
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />
        <Controller
          control={form.control}
          name="password"
          render={({ field, fieldState }) => (
            <Field className="gap-1.5" data-invalid={fieldState.invalid} data-disabled={disabled}>
              <FieldLabel htmlFor="login-password">Password</FieldLabel>
              <Input
                {...field}
                id="login-password"
                type="password"
                placeholder="••••••••"
                autoComplete="current-password"
                disabled={disabled}
                aria-invalid={fieldState.invalid}
              />
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />
      </FieldGroup>
      <Link className="self-end text-primary text-sm hover:underline" href="/auth/v1/forgot-password">
        Forgot password?
      </Link>
      <Button className="w-full" type="submit" disabled={disabled}>
        {submitLabel}
      </Button>
      {phoneEnabled && (
        <Button type="button" variant="outline" onClick={() => setUsePhone(true)}>
          Sign in with a phone code
        </Button>
      )}
      {process.env.NEXT_PUBLIC_GOOGLE_SIGN_IN_ENABLED === "true" && <GoogleSignIn />}
      <Link className="text-center text-primary text-sm hover:underline" href="/auth/v1/register">
        Invited staff? Create your account
      </Link>
      <noscript>Enable JavaScript to sign in securely.</noscript>
    </form>
  );
}
