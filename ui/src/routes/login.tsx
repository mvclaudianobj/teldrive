import { Button, Card, Description, Input, Label, Spinner, Tabs, TextField } from "@heroui/react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { $api } from "@/api/client";
import { userMessage } from "@/api/errors";
import { currentUserQueryOptions } from "@/auth/queries";
import { newIdempotencyKey } from "@/features/shared/idempotency";
import { useTimeOnlyFormatter } from "@/lib/format";
import { useAppLocale } from "@/lib/locale";
import { getQueryClient } from "@/lib/queryClient";
import { useTheme } from "@/lib/theme";
import PhoneIcon from "~icons/gravity-ui/person";
import QrIcon from "~icons/gravity-ui/qr-code";
import ShieldIcon from "~icons/gravity-ui/shield-check";

type Step = "phone" | "code" | "password";
type Flow = {
  flowId: string;
  expiresAt: string;
  passwordRequired?: boolean;
  state?: string;
  qrUrl?: string;
  qrExpiresAt?: string;
};
type CookieSession = { authenticated: true; expiresAt: string };

export const Route = createFileRoute("/login")({
  validateSearch: (search: Record<string, unknown>) => ({
    redirect:
      typeof search.redirect === "string" && search.redirect.startsWith("/")
        ? search.redirect
        : "/files",
  }),
  component: LoginPage,
});

function isSession(value: unknown): value is CookieSession {
  return Boolean(value && typeof value === "object" && "authenticated" in value);
}

function LoginPage() {
  const navigate = useNavigate();
  const { t } = useAppLocale();
  const { resolvedTheme } = useTheme();
  const brandTheme = resolvedTheme === "dark" ? "escuro" : "claro";
  const versionLabel = import.meta.env.VITE_APP_VERSION;
  const copyrightYear = new Date().getFullYear();
  useEffect(() => {
    const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (favicon) favicon.href = `/images/marks-drive/icon-${brandTheme}-32.png`;
  }, [resolvedTheme]);
  const formatTime = useTimeOnlyFormatter();
  const { redirect } = Route.useSearch();
  const [method, setMethod] = useState<"phone" | "qr">("phone");
  const [step, setStep] = useState<Step>("phone");
  const [flowId, setFlowId] = useState("");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [qrUrl, setQrUrl] = useState("");
  const [qrExpiry, setQrExpiry] = useState("");

  const startPhone = $api.useMutation("post", "/v1/auth/telegram/start");
  const verifyCode = $api.useMutation("post", "/v1/auth/cookie/telegram/verify-code");
  const verifyPassword = $api.useMutation("post", "/v1/auth/cookie/telegram/verify-password");
  const startQr = $api.useMutation("post", "/v1/auth/telegram/qr/start");
  const pollQr = $api.useMutation("post", "/v1/auth/cookie/telegram/qr/poll");
  const pending = startPhone.isPending || verifyCode.isPending || verifyPassword.isPending;

  useEffect(() => {
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused.matches("input")) {
      focused.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [step]);

  const finish = async () => {
    const query = currentUserQueryOptions();
    const qc = getQueryClient();
    await qc.invalidateQueries({ queryKey: query.queryKey });
    await qc.ensureQueryData(query);
    toast.success(t("login.signedIn"));
    await navigate({ to: redirect, replace: true });
  };

  const submitPhone = async () => {
    try {
      if (step === "phone") {
        const result = (await startPhone.mutateAsync({
          params: { header: { "Idempotency-Key": newIdempotencyKey() } },
          body: { phoneNumber: phone.trim() },
        })) as Flow;
        setFlowId(result.flowId);
        setStep(result.passwordRequired ? "password" : "code");
        return;
      }
      if (step === "code") {
        const result = await verifyCode.mutateAsync({
          params: { header: { "Idempotency-Key": newIdempotencyKey() } },
          body: { flowId, code: code.trim() },
        });
        if (isSession(result)) await finish();
        else setStep("password");
        return;
      }
      const result = await verifyPassword.mutateAsync({
        params: { header: { "Idempotency-Key": newIdempotencyKey() } },
        body: { flowId, password },
      });
      if (isSession(result)) await finish();
    } catch (error) {
      toast.error(t("login.signInFailed"), { description: userMessage(error) });
    }
  };

  useEffect(() => {
    if (method !== "qr") return;
    let active = true;
    let polling = false;
    let timer = 0;
    void startQr
      .mutateAsync({ params: { header: { "Idempotency-Key": newIdempotencyKey() } } })
      .then((result) => {
        if (!active) return;
        const flow = result as Flow;
        setFlowId(flow.flowId);
        setQrUrl(flow.qrUrl ?? "");
        setQrExpiry(flow.qrExpiresAt ?? flow.expiresAt);
        timer = window.setInterval(async () => {
          if (!active || polling) return;
          polling = true;
          try {
            const next = await pollQr.mutateAsync({
              params: { header: { "Idempotency-Key": newIdempotencyKey() } },
              body: { flowId: flow.flowId },
            });
            if (!active) return;
            if (isSession(next)) {
              active = false;
              window.clearInterval(timer);
              await finish();
              return;
            }
            const state = next as Flow;
            if (state.state === "password_required") {
              active = false;
              window.clearInterval(timer);
              setMethod("phone");
              setStep("password");
              return;
            }
            if (state.qrUrl) setQrUrl(state.qrUrl);
            if (state.qrExpiresAt) setQrExpiry(state.qrExpiresAt);
          } catch (error) {
            if (!active) return;
            active = false;
            window.clearInterval(timer);
            toast.error(t("login.qrStopped"), { description: userMessage(error) });
          } finally {
            polling = false;
          }
        }, 2500);
      })
      .catch((error) => {
        if (active) toast.error(t("login.qrFailed"), { description: userMessage(error) });
      });
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [method]);

  return (
    <main className="login-page grid min-h-dvh bg-background text-foreground lg:grid-cols-[minmax(0,1.1fr)_minmax(24rem,0.9fr)]">
      <section className="hidden border-r border-border bg-sidebar/70 p-12 lg:flex lg:flex-col lg:justify-between">
        <img
          src={`/images/marks-drive/banner-${brandTheme}-1200.webp`}
          alt="Marks Drive"
          className="h-auto w-64 max-w-full rounded-xl object-contain"
        />
        <div className="my-auto max-w-xl">
          <p className="mb-3 text-xs font-medium uppercase tracking-[0.16em] text-accent">
            {t("login.kicker")}
          </p>
          <h1 className="text-4xl font-semibold tracking-tight">{t("login.heroTitle")}</h1>
          <p className="mt-4 max-w-lg text-sm leading-6 text-muted">{t("login.heroDescription")}</p>
        </div>
      </section>
      <section className="login-form-panel flex h-dvh min-h-0 min-w-0 flex-col items-center overflow-x-hidden overflow-y-auto overscroll-contain">
        <Card
          data-testid="login-card"
          className="my-auto w-full min-w-0 max-w-md shrink-0 border border-border bg-surface/90 shadow-xl"
        >
          <Card.Header className="block min-w-0 px-3 pt-5 min-[400px]:px-4 sm:px-6 sm:pt-6">
            <img
              src={`/images/marks-drive/icon-${brandTheme}-128.png`}
              alt="MarksDrive"
              className="login-brand-mark mx-auto mb-3 object-contain lg:hidden"
            />
            <Card.Title className="text-center">{t("login.cardTitle")}</Card.Title>
          </Card.Header>
          <Card.Content className="w-full min-w-0 space-y-5 px-3 pb-5 min-[400px]:px-4 sm:px-6 sm:pb-6">
            <Tabs
              className="w-full min-w-0"
              selectedKey={method}
              onSelectionChange={(key) => {
                setMethod(key as "phone" | "qr");
                setStep("phone");
              }}
            >
              <Tabs.ListContainer className="w-full min-w-0">
                <Tabs.List
                  aria-label={t("login.methodLabel")}
                  className="grid w-full min-w-0 grid-cols-2"
                >
                  <Tabs.Tab
                    id="phone"
                    aria-label={t("login.phoneTab")}
                    className="flex w-full min-w-0 items-center justify-center gap-1 px-1.5 text-xs min-[360px]:px-2 min-[360px]:text-sm"
                  >
                    <PhoneIcon className="size-4 shrink-0" />
                    <span className="min-w-0 truncate max-[359px]:hidden">
                      {t("login.phoneTab")}
                    </span>
                  </Tabs.Tab>
                  <Tabs.Tab
                    id="qr"
                    aria-label={t("login.qrTab")}
                    className="flex w-full min-w-0 items-center justify-center gap-1 px-1.5 text-xs min-[360px]:px-2 min-[360px]:text-sm"
                  >
                    <QrIcon className="size-4 shrink-0" />
                    <span className="min-w-0 truncate max-[359px]:hidden">{t("login.qrTab")}</span>
                  </Tabs.Tab>
                </Tabs.List>
              </Tabs.ListContainer>
              <Tabs.Panel id="phone" className="min-w-0 space-y-4 pt-4">
                {step === "phone" && (
                  <TextField className="grid min-w-0 gap-1">
                    <Label>{t("login.phoneLabel")}</Label>
                    <Input
                      className="w-full min-w-0 max-w-full"
                      autoFocus
                      placeholder="+12025550123"
                      value={phone}
                      onChange={(event) => setPhone(event.target.value)}
                    />
                    <Description>{t("login.phoneHint")}</Description>
                  </TextField>
                )}
                {step === "code" && (
                  <TextField className="grid min-w-0 gap-1">
                    <Label>{t("login.codeLabel")}</Label>
                    <Input
                      className="w-full min-w-0 max-w-full"
                      autoFocus
                      inputMode="numeric"
                      value={code}
                      onChange={(event) => setCode(event.target.value)}
                    />
                  </TextField>
                )}
                {step === "password" && (
                  <TextField className="grid min-w-0 gap-1">
                    <Label>{t("login.passwordLabel")}</Label>
                    <Input
                      className="w-full min-w-0 max-w-full"
                      autoFocus
                      type="password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                    />
                  </TextField>
                )}
                <Button
                  className="w-full min-w-0"
                  onPress={submitPhone}
                  isDisabled={
                    pending ||
                    (step === "phone" ? !phone.trim() : step === "code" ? !code.trim() : !password)
                  }
                >
                  {pending ? <Spinner size="sm" /> : <ShieldIcon className="size-4" />}
                  {step === "phone" ? t("login.sendCode") : t("login.verify")}
                </Button>
                {step !== "phone" && (
                  <Button
                    variant="ghost"
                    className="w-full min-w-0"
                    onPress={() => {
                      setStep("phone");
                      setFlowId("");
                      setCode("");
                      setPassword("");
                    }}
                  >
                    {t("login.startAgain")}
                  </Button>
                )}
              </Tabs.Panel>
              <Tabs.Panel id="qr" className="min-w-0 space-y-4 pt-4">
                <div className="grid min-h-72 w-full min-w-0 place-items-center rounded-xl border border-border bg-white p-3 text-black min-[360px]:p-5">
                  {qrUrl ? (
                    <QRCodeSVG
                      value={qrUrl}
                      size={220}
                      className="h-auto max-w-full"
                      aria-label={t("login.qrAria")}
                    />
                  ) : (
                    <Spinner size="lg" />
                  )}
                </div>
                <div className="text-center">
                  <p className="font-medium">{t("login.scanTitle")}</p>
                  <p className="mt-1 text-xs text-muted">{t("login.scanHint")}</p>
                  <p className="mt-2 text-xs text-muted">
                    {t("login.expires")}{" "}
                    {qrExpiry ? formatTime.format(new Date(qrExpiry)) : t("login.qrSoon")}
                  </p>
                </div>
              </Tabs.Panel>
            </Tabs>
          </Card.Content>
        </Card>
        <footer
          data-testid="login-footer"
          className="mt-4 mb-1 flex w-full max-w-md shrink-0 flex-wrap items-center justify-center gap-x-2 gap-y-0.5 px-2 text-center text-xs text-muted"
        >
          <span className="[overflow-wrap:anywhere]">
            MarksDrive v{versionLabel} · © {copyrightYear} Marks
          </span>
        </footer>
      </section>
    </main>
  );
}
