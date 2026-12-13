import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { api } from "@/lib/api-client";
import { useAuthStore } from "@/store/auth.store";
import { BrandMark } from "@/components/BrandMark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

const schema = z.object({
  email: z.string().email("Enter a valid email"),
  password: z.string().min(6, "Password must be at least 6 characters"),
});
type FormData = z.infer<typeof schema>;

export function LoginPage() {
  useDocumentTitle("Sign In");
  const navigate = useNavigate();
  const { setAccessToken, setUser } = useAuthStore();
  const [error, setError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [mfaRequired, setMfaRequired] = useState(false);
  const [mfaCode, setMfaCode] = useState("");
  const [verifyingMfa, setVerifyingMfa] = useState(false);

  const {
    register,
    handleSubmit,
    getValues,
    formState: { errors, isSubmitting },
  } = useForm<FormData>({
    mode: "onTouched",
    resolver: zodResolver(schema),
  });

  const onSubmit = async (data: FormData) => {
    setError("");
    try {
      const res = await api.post<{
        mfaRequired?: boolean;
        accessToken?: string;
        user?: { id: number; email: string; name: string; roles: string[] };
      }>("/auth/login", data);
      if (res.mfaRequired) {
        setMfaRequired(true);
        return;
      }
      if (res.accessToken && res.user) {
        setAccessToken(res.accessToken);
        setUser(res.user);
        navigate("/dashboard");
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Invalid credentials");
    }
  };

  const onMfaSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!/^\d{6}$/.test(mfaCode)) {
      setError("MFA code must be exactly 6 digits");
      return;
    }
    setVerifyingMfa(true);
    try {
      const data = getValues();
      const res = await api.post<{
        accessToken: string;
        user: { id: number; email: string; name: string; roles: string[] };
      }>("/auth/login", { ...data, code: mfaCode });
      setAccessToken(res.accessToken);
      setUser(res.user);
      navigate("/dashboard");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Invalid MFA code");
    } finally {
      setVerifyingMfa(false);
    }
  };

  return (
    <div className="min-h-dvh flex items-center justify-center bg-background bf-surface-grid px-4 py-10">
      <div className="w-full max-w-sm">
        {/* Logo */}
        <div className="text-center mb-6">
          <BrandMark size="lg" className="mb-3" />
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Bedrock Forge
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            WordPress infrastructure &amp; operations console
          </p>
        </div>

        <Card className="border-border/80 shadow-lg shadow-black/5 dark:shadow-black/30">
          <CardHeader className="pb-4">
            <CardTitle className="text-base font-semibold">
              {mfaRequired ? "Two-Factor Authentication" : "Sign in"}
            </CardTitle>
            <CardDescription>
              {mfaRequired
                ? "Enter the 6-digit verification code from your authenticator app"
                : "Enter your credentials to access the dashboard"}
            </CardDescription>
          </CardHeader>

          <CardContent>
            {mfaRequired ? (
              <form onSubmit={onMfaSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="mfaCode">Verification Code</Label>
                  <Input
                    id="mfaCode"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={6}
                    placeholder="000000"
                    className="text-center font-mono text-lg tracking-[0.35em]"
                    value={mfaCode}
                    onChange={(e) =>
                      setMfaCode(e.target.value.replace(/\D/g, ""))
                    }
                    autoFocus
                  />
                </div>

                {error && (
                  <div
                    role="alert"
                    className="rounded-md bg-destructive/10 border border-destructive/20 px-3 py-2"
                  >
                    <p className="text-destructive text-sm">{error}</p>
                  </div>
                )}

                <Button
                  type="submit"
                  className="w-full"
                  disabled={verifyingMfa}
                >
                  {verifyingMfa ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Verifying…
                    </>
                  ) : (
                    "Verify & Sign in"
                  )}
                </Button>

                <div className="text-center">
                  <button
                    type="button"
                    onClick={() => {
                      setMfaRequired(false);
                      setMfaCode("");
                      setError("");
                    }}
                    className="text-xs text-muted-foreground hover:text-foreground underline rounded-md px-2 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors cursor-pointer"
                  >
                    Back to login
                  </button>
                </div>
              </form>
            ) : (
              <>
                <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="email">Email</Label>
                    <Input
                      id="email"
                      {...register("email")}
                      type="email"
                      placeholder="you@company.com"
                      autoComplete="email"
                      aria-invalid={errors.email ? "true" : undefined}
                      aria-describedby={errors.email ? "login-email-error" : undefined}
                      autoFocus
                    />
                    {errors.email && (
                      <p
                        id="login-email-error"
                        className="text-destructive text-xs"
                      >
                        {errors.email.message}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="password">Password</Label>
                    <div className="relative">
                      <Input
                        id="password"
                        {...register("password")}
                        type={showPassword ? "text" : "password"}
                        placeholder="••••••••"
                        autoComplete="current-password"
                        aria-invalid={errors.password ? "true" : undefined}
                        aria-describedby={
                          errors.password ? "login-password-error" : undefined
                        }
                        className="pr-10"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors cursor-pointer"
                      >
                        {showPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                        <span className="sr-only">
                          {showPassword ? "Hide password" : "Show password"}
                        </span>
                      </button>
                    </div>
                    {errors.password && (
                      <p
                        id="login-password-error"
                        className="text-destructive text-xs"
                      >
                        {errors.password.message}
                      </p>
                    )}
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="rounded-md bg-destructive/10 border border-destructive/20 px-3 py-2"
                    >
                      <p className="text-destructive text-sm">{error}</p>
                    </div>
                  )}

                  <Button
                    type="submit"
                    className="w-full"
                    disabled={isSubmitting}
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        Signing in…
                      </>
                    ) : (
                      "Sign in"
                    )}
                  </Button>
                </form>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
