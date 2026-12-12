import * as React from "react";
import { Download, KeyRound, Loader2, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/auth/auth";
import { useI18n } from "@/i18n";
import { changePassword, deleteAccount, exportMyData } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { download } from "@/lib/zip";

function PasswordForm() {
  const { t } = useI18n();
  const [current, setCurrent] = React.useState("");
  const [next, setNext] = React.useState("");
  const [again, setAgain] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (next !== again) return setError(t("err.password_mismatch"));
    setBusy(true);
    try {
      await changePassword(current, next);
      toast.success(t("privacy.passwordChanged"));
      setCurrent(""); setNext(""); setAgain("");
    } catch (err) {
      setError(errorText(err, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-3 sm:max-w-sm">
      <div className="grid gap-1.5"><Label htmlFor="pw-current">{t("privacy.current")}</Label>
        <Input id="pw-current" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required /></div>
      <div className="grid gap-1.5"><Label htmlFor="pw-next">{t("privacy.next")}</Label>
        <Input id="pw-next" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required minLength={10} maxLength={128} />
        <p className="text-xs text-muted-foreground">{t("privacy.rules")}</p></div>
      <div className="grid gap-1.5"><Label htmlFor="pw-again">{t("privacy.again")}</Label>
        <Input id="pw-again" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} required /></div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div><Button type="submit" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <KeyRound />} {t("privacy.change")}</Button></div>
    </form>
  );
}

function DeleteAccount() {
  const { t } = useI18n();
  const auth = useAuth();
  const [password, setPassword] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");

  async function confirm(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await deleteAccount(password);
      toast.success(t("privacy.deleted"));
      await auth.refresh();
      location.hash = "#/home";
    } catch (err) {
      setError(errorText(err, t));
      setBusy(false);
    }
  }

  return (
    <Dialog onOpenChange={() => { setPassword(""); setError(""); }}>
      <DialogTrigger asChild><Button variant="outline" className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"><Trash2 /> {t("privacy.delete")}</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("privacy.deleteTitle")}</DialogTitle>
          <DialogDescription>{t("privacy.deleteBody")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={confirm} className="grid gap-3">
          <Label htmlFor="del-password">{t("privacy.confirmPassword")}</Label>
          <Input id="del-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus />
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button type="submit" variant="destructive" disabled={busy || !password}>{busy ? <Loader2 className="animate-spin" /> : <Trash2 />} {t("privacy.deleteForever")}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Password, a copy of everything stored, and account deletion: the person's own data, in their hands. */
export function AccountPrivacy() {
  const { t } = useI18n();
  const [exporting, setExporting] = React.useState(false);

  async function exportData() {
    setExporting(true);
    try {
      const data = await exportMyData();
      download("bugsmith-my-data.json", new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    } catch (err) {
      toast.error(errorText(err, t));
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card className="gap-4">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><KeyRound className="size-5" /> {t("privacy.passwordTitle")}</CardTitle>
        </CardHeader>
        <CardContent><PasswordForm /></CardContent>
      </Card>
      <Card className="gap-4">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><ShieldCheck className="size-5" /> {t("privacy.title")}</CardTitle>
          <CardDescription>{t("privacy.lede")}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5">
          <div className="grid gap-2">
            <p className="text-sm">{t("privacy.exportBody")}</p>
            <div><Button variant="outline" onClick={exportData} disabled={exporting}>{exporting ? <Loader2 className="animate-spin" /> : <Download />} {t("privacy.export")}</Button></div>
          </div>
          <div className="grid gap-2 border-t pt-5">
            <p className="text-sm">{t("privacy.deleteHint")}</p>
            <div><DeleteAccount /></div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
