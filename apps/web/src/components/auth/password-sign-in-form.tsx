import { standardSchemaResolver } from "@hookform/resolvers/standard-schema";
import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod/v4";
import { Button } from "@/components/ui/button";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth-client";
import { toast } from "@/lib/toast";
import { AuthCaptcha } from "./auth-captcha";
import {
  authFieldClassName,
  authLabelClassName,
  authMessageClassName,
} from "./auth-form-styles";
import { PasswordInput } from "./password-input";
import { isTwoFactorRedirect } from "./two-factor-state";
import type { AuthCaptcha as AuthCaptchaState } from "./use-auth-captcha";

type PasswordSignInValues = { email: string; password: string };

type PasswordSignInFormProps = {
  defaultEmail?: string;
  canResetPassword?: boolean;
  captcha: AuthCaptchaState;
  disabled?: boolean;
  autoFocus?: boolean;
  onSuccess: () => void;
  onTwoFactor: () => void;
  onEmailChange?: (email: string) => void;
};

export function PasswordSignInForm({
  defaultEmail,
  canResetPassword = false,
  captcha,
  disabled = false,
  autoFocus = false,
  onSuccess,
  onTwoFactor,
  onEmailChange,
}: PasswordSignInFormProps) {
  const { t } = useTranslation();
  const [isPending, setIsPending] = useState(false);
  const schema = useMemo(
    () =>
      z.object({
        email: z.email(t("auth:forms.invalidEmail")),
        password: z.string().min(1, t("auth:forms.passwordRequired")),
      }),
    [t],
  );
  const form = useForm<PasswordSignInValues>({
    resolver: standardSchemaResolver(schema),
    defaultValues: { email: defaultEmail ?? "", password: "" },
  });

  // The sign-in page swaps forms; it keeps what was typed for the next one.
  useEffect(() => {
    if (!onEmailChange) return;
    const watcher = form.watch((values) => onEmailChange(values.email ?? ""));
    return () => watcher.unsubscribe();
  }, [form, onEmailChange]);

  const onSubmit = async ({ email, password }: PasswordSignInValues) => {
    if (captcha.pending) return;
    setIsPending(true);
    try {
      const result = await authClient.signIn.email(
        { email, password },
        { headers: captcha.headers },
      );
      if (result.error) {
        toast.error(
          result.error.code === "EMAIL_NOT_VERIFIED"
            ? t("auth:signInForm.emailNotVerified")
            : result.error.message || t("auth:signInForm.failedSignIn"),
        );
        setIsPending(false);
        captcha.reset();
        return;
      }
      if (isTwoFactorRedirect(result.data)) onTwoFactor();
      else onSuccess();
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t("auth:signInForm.failedSignIn"),
      );
      setIsPending(false);
      captcha.reset();
    }
  };

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        className="flex flex-col gap-4"
        noValidate
      >
        <FormField
          control={form.control}
          name="email"
          render={({ field }) => (
            <FormItem className={authFieldClassName}>
              <FormLabel className={authLabelClassName}>
                {t("auth:forms.email")}
              </FormLabel>
              <FormControl>
                <Input
                  size="lg"
                  type="email"
                  autoComplete="email"
                  autoFocus={autoFocus}
                  placeholder={t("auth:forms.emailPlaceholder")}
                  {...field}
                />
              </FormControl>
              <FormMessage className={authMessageClassName} />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="password"
          render={({ field }) => (
            <FormItem className={authFieldClassName}>
              <div className="flex items-center justify-between gap-2">
                <FormLabel className={authLabelClassName}>
                  {t("auth:forms.password")}
                </FormLabel>
                {canResetPassword ? (
                  <Link
                    to="/auth/forgot-password"
                    className="text-[13px] text-muted-foreground leading-4 underline decoration-muted-foreground/50 underline-offset-[3px] transition-colors hover:text-foreground"
                  >
                    {t("auth:passwordReset.forgotPassword")}
                  </Link>
                ) : null}
              </div>
              <FormControl>
                <PasswordInput
                  autoComplete="current-password"
                  placeholder={t("auth:forms.passwordPlaceholder")}
                  {...field}
                />
              </FormControl>
              <FormMessage className={authMessageClassName} />
            </FormItem>
          )}
        />
        <AuthCaptcha captcha={captcha} />
        <Button
          type="submit"
          size="lg"
          className="w-full"
          loading={isPending}
          disabled={disabled || captcha.pending}
        >
          {t("auth:signIn.submitPassword")}
        </Button>
      </form>
    </Form>
  );
}
