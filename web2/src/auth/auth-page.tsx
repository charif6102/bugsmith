import * as React from "react";
import { ArrowLeft, Eye, EyeOff, Loader2, LockKeyhole, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useI18n, type Key } from "@/i18n";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import { emailOk, passwordOk, passwordScore, useAuth } from "./auth";

function PasswordField({ id, value, onChange, autoComplete, invalid, describedBy }: {
  id: string; value: string; onChange: (v: string) => void; autoComplete: string; invalid?: boolean; describedBy?: string;
}) {
  const { t } = useI18n();
  const [show, setShow] = React.useState(false);
  return (
    <div className="relative">
      <Input id={id} type={show ? "text" : "password"} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete}
        aria-invalid={invalid || undefined} aria-describedby={describedBy} className="pr-11" required maxLength={128} />
      <button type="button" onClick={() => setShow(!show)} aria-label={show ? t("auth.hide") : t("auth.show")}
        className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full p-1.5 text-muted-foreground hover:bg-background hover:text-foreground">
        {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
}

function Strength({ password }: { password: string }) {
  const { t } = useI18n();
  const score = passwordScore(password);
  const level = (["weak", "weak", "fair", "good", "strong"] as const)[score];
  const color = ["bg-wrong", "bg-wrong", "bg-partial", "bg-pass", "bg-pass"][score];
  return (
    <div className="grid gap-1.5" aria-live="polite">
      <div className="grid grid-cols-4 gap-1">
        {[1, 2, 3, 4].map((i) => <span key={i} className={cn("h-1.5 rounded-full transition-colors", i <= score ? color : "bg-muted")} />)}
      </div>
      {password && <p className="text-xs text-muted-foreground">{t("auth.strength", { level: t(`auth.${level}` as Key) })}</p>}
    </div>
  );
}

function errorText(e: unknown, t: (k: Key, v?: Record<string, string | number>) => string) {
  const code = e instanceof ApiError ? e.code : "network";
  const key = `err.${code}` as Key;
  const s = t(key);
  return s === key ? t("err.generic", { code }) : s;
}

export function AuthPage({ onDone, starting = false }: { onDone: () => void; starting?: boolean }) {
  const { t } = useI18n();
  const auth = useAuth();
  const [tab, setTab] = React.useState(() => (window.location.hash.includes("register") ? "register" : "signin"));
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [touched, setTouched] = React.useState(false);

  const switchTab = (v: string) => { setTab(v); setError(""); setTouched(false); setPassword(""); setConfirm(""); };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    setError("");
    const em = email.trim().toLowerCase();
    if (!emailOk(em)) return setError(t("err.invalid_email"));
    if (tab === "register") {
      if (name.trim().length < 2 || name.trim().length > 60) return setError(t("err.invalid_name"));
      if (!passwordOk(password)) return setError(t("err.weak_password"));
      if (password !== confirm) return setError(t("err.password_mismatch"));
    } else if (!password) return setError(t("err.invalid_credentials"));
    setBusy(true);
    try {
      const u = tab === "register" ? await auth.signUp(name.trim(), em, password) : await auth.signIn(em, password);
      toast.success(t("auth.welcome", { name: u.name }));
      onDone();
    } catch (err) {
      setError(errorText(err, t));
    } finally {
      setBusy(false);
    }
  }

  if (!auth.available) {
    return (
      <div className="mx-auto grid max-w-md gap-4 py-16">
        {starting ? (
          <Alert><Loader2 className="animate-spin" /><AlertTitle>{t("run.startingTitle")}</AlertTitle><AlertDescription>{t("run.startingBody")}</AlertDescription></Alert>
        ) : (
          <Alert><LockKeyhole /><AlertTitle>{t("auth.unavailableTitle")}</AlertTitle><AlertDescription>{t("auth.unavailableBody")}</AlertDescription></Alert>
        )}
        <Button variant="outline" className="w-fit" onClick={onDone}><ArrowLeft /> {t("auth.back")}</Button>
      </div>
    );
  }

  const invalidEmail = touched && !emailOk(email.trim());
  return (
    <div className="mx-auto grid max-w-md gap-6 py-10 sm:py-16">
      <Card className="gap-5">
        <CardHeader>
          <div className="mb-2 flex size-11 items-center justify-center rounded-2xl bg-primary text-primary-foreground"><LockKeyhole className="size-5" /></div>
          <CardTitle className="text-2xl">{t("auth.title")}</CardTitle>
          <CardDescription>{t("auth.lede")}</CardDescription>
        </CardHeader>
        <CardContent>
          <Tabs value={tab} onValueChange={switchTab}>
            <TabsList className="w-full">
              <TabsTrigger value="signin">{t("auth.signIn")}</TabsTrigger>
              <TabsTrigger value="register">{t("auth.register")}</TabsTrigger>
            </TabsList>
            {(["signin", "register"] as const).map((mode) => (
              <TabsContent key={mode} value={mode}>
                <form onSubmit={submit} className="mt-3 grid gap-4" noValidate>
                  {mode === "register" && (
                    <div className="grid gap-2">
                      <Label htmlFor={`${mode}-name`}>{t("auth.name")}</Label>
                      <Input id={`${mode}-name`} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={60} required
                        aria-invalid={(touched && name.trim().length < 2) || undefined} />
                    </div>
                  )}
                  <div className="grid gap-2">
                    <Label htmlFor={`${mode}-email`}>{t("auth.email")}</Label>
                    <Input id={`${mode}-email`} type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)}
                      autoComplete="email" maxLength={254} required aria-invalid={invalidEmail || undefined} placeholder="you@example.com" />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor={`${mode}-password`}>{t("auth.password")}</Label>
                    <PasswordField id={`${mode}-password`} value={password} onChange={setPassword}
                      autoComplete={mode === "register" ? "new-password" : "current-password"} describedBy={mode === "register" ? "pw-rules" : undefined}
                      invalid={touched && mode === "register" && !passwordOk(password)} />
                    {mode === "register" && (<>
                      <Strength password={password} />
                      <p id="pw-rules" className="text-xs text-muted-foreground">{t("auth.rules")}</p>
                    </>)}
                  </div>
                  {mode === "register" && (
                    <div className="grid gap-2">
                      <Label htmlFor="register-confirm">{t("auth.confirm")}</Label>
                      <PasswordField id="register-confirm" value={confirm} onChange={setConfirm} autoComplete="new-password"
                        invalid={touched && confirm !== password} />
                    </div>
                  )}
                  {error && <p role="alert" className="rounded-2xl bg-destructive/10 px-4 py-2.5 text-sm text-destructive">{error}</p>}
                  <Button type="submit" size="lg" disabled={busy} className="mt-1">
                    {busy && <Loader2 className="animate-spin" />}
                    {busy ? t("auth.working") : mode === "register" ? t("auth.submitRegister") : t("auth.submitSignIn")}
                  </Button>
                </form>
              </TabsContent>
            ))}
          </Tabs>
        </CardContent>
      </Card>
      <p className="flex items-center justify-center gap-2 text-center text-xs text-muted-foreground">
        <ShieldCheck className="size-4" /> {t("auth.privacy")}
      </p>
    </div>
  );
}
