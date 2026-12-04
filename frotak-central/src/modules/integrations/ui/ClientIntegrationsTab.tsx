import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, MapPin, PlugZap, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { StatusPill } from "@/components/kit/ui-kit";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatAgo, formatDateTime, toEpoch } from "@/modules/control-panel/ui/format";
import { ErrorBlock, LoadingBlock } from "@/modules/control-panel/ui/shared";
import {
  integrationProviders,
  type IntegrationDraft,
  type IntegrationProvider,
  type IntegrationSyncResult,
  type IntegrationTestResult,
  type TenantIntegration,
  type TenantIntegrations,
} from "@/modules/integrations/domain/integrations";
import {
  listTenantIntegrationsFn,
  removeTenantIntegrationFn,
  saveTenantIntegrationFn,
  syncTenantIntegrationFn,
  testTenantIntegrationFn,
} from "@/modules/integrations/server";
import { CopyButton, Section } from "@/modules/tenants/ui/client-ui";

type Busy = null | "test" | "save" | "disable" | "sync" | "remove";

function errorText(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function statusOf(current: TenantIntegration | null) {
  if (!current) return { label: "Não configurada", tone: "neutral" as const };
  if (current.status !== "active") return { label: "Desativada", tone: "warning" as const };
  if (current.lastError) return { label: "Ativa, com erro", tone: "danger" as const };
  return { label: "Ativa", tone: "success" as const };
}

function Metric({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-border bg-background/40 px-3 py-2">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className="text-sm font-semibold">{value}</p>
      {hint ? <p className="text-[11px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function PlateList({ title, plates }: { title: string; plates: string[] }) {
  if (!plates.length) return null;
  return (
    <details className="rounded-xl border border-border bg-background/40 px-3 py-2">
      <summary className="cursor-pointer text-xs font-semibold">
        {title} ({plates.length})
      </summary>
      <div className="mt-2 flex items-start gap-1">
        <p className="min-w-0 flex-1 font-mono text-xs leading-relaxed break-words text-muted-foreground">
          {plates.join(", ")}
        </p>
        <CopyButton value={plates.join("\n")} label="Copiar placas" />
      </div>
    </details>
  );
}

function TestResult({ result }: { result: IntegrationTestResult }) {
  const { plates, sample } = result;
  return (
    <div className="space-y-2 rounded-xl border border-success/30 bg-success/5 p-3">
      <p className="flex items-center gap-2 text-sm font-semibold text-success">
        <CheckCircle2 className="size-4" />
        Conexão certa: {result.vehicles} veículo(s) na conta da Sascar
      </p>
      <p className="text-xs text-muted-foreground">
        {plates.matched.length} placa(s) já cadastrada(s) no TMS deste cliente aparecem no mapa.
        {plates.missingInTms.length
          ? ` ${plates.missingInTms.length} placa(s) da Sascar ainda não estão no TMS: cadastre em Veículos para elas aparecerem.`
          : ""}
      </p>
      {sample ? (
        <p className="flex items-start gap-2 text-xs">
          <MapPin className="mt-0.5 size-3.5 shrink-0 text-success" />
          <span>
            Última posição de <strong>{sample.plate}</strong>
            {sample.city ? ` em ${sample.city}${sample.state ? `/${sample.state}` : ""}` : ""}{" "}
            {formatDateTime(toEpoch(sample.recordedAt))}
            {sample.speed !== null ? ` · ${sample.speed} km/h` : ""} ·{" "}
            <a
              className="underline"
              href={`https://www.google.com/maps?q=${sample.latitude},${sample.longitude}`}
              target="_blank"
              rel="noreferrer"
            >
              ver no mapa
            </a>
          </span>
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          Nenhum dos veículos consultados mandou posição nas últimas 6 horas.
        </p>
      )}
      <PlateList title="Placas da Sascar sem cadastro no TMS" plates={plates.missingInTms} />
      <PlateList title="Veículos do TMS sem rastreador nesta conta" plates={plates.notTracked} />
      <p className="text-[11px] text-muted-foreground">
        O teste só lê a lista de veículos e o histórico: não mexe na fila de posições. Levou{" "}
        {(result.elapsedMs / 1000).toFixed(1)} s.
      </p>
    </div>
  );
}

function ProviderCard({
  tenantId,
  provider,
  state,
  canOperate,
  onState,
}: {
  tenantId: string;
  provider: IntegrationProvider;
  state: TenantIntegrations;
  canOperate: boolean;
  onState: (next: TenantIntegrations) => void;
}) {
  const current = state.integrations.find((item) => item.provider === provider.code) ?? null;
  const [form, setForm] = useState({
    user: current?.user ?? "",
    password: "",
    wsdlUrl: current?.wsdlUrl ?? "",
  });
  const [busy, setBusy] = useState<Busy>(null);
  const [test, setTest] = useState<IntegrationTestResult | null>(null);
  const [sync, setSync] = useState<IntegrationSyncResult | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const status = statusOf(current);
  const fleet = state.fleet;
  const active = current?.status === "active";

  function draft(nextStatus: "active" | "inactive"): IntegrationDraft {
    return { provider: provider.code, status: nextStatus, ...form };
  }

  async function run<T>(kind: Busy, work: () => Promise<T>, fallback: string) {
    setBusy(kind);
    try {
      return await work();
    } catch (error) {
      toast.error(errorText(error, fallback));
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function runTest() {
    setSync(null);
    const result = await run(
      "test",
      () => testTenantIntegrationFn({ data: { tenantId, draft: draft("active") } }),
      "Não foi possível testar.",
    );
    setTest(result);
  }

  async function save(nextStatus: "active" | "inactive", kind: Busy) {
    const result = await run(
      kind,
      () => saveTenantIntegrationFn({ data: { tenantId, draft: draft(nextStatus) } }),
      "Não foi possível salvar.",
    );
    if (!result) return;
    onState(result.state);
    if (result.test) setTest(result.test);
    setForm((previous) => ({ ...previous, password: "" }));
    toast.success(
      nextStatus === "active"
        ? "Integração ativa. O TMS do cliente sincroniza a cada minuto."
        : "Integração salva e desativada.",
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    await save("active", "save");
  }

  async function syncNow() {
    const result = await run(
      "sync",
      () => syncTenantIntegrationFn({ data: { tenantId, provider: provider.code } }),
      "Não foi possível sincronizar.",
    );
    if (!result) return;
    onState(result.state);
    setSync(result.result);
    if (result.result.ok) toast.success(result.result.message);
    else toast.error(result.result.message);
  }

  async function remove() {
    const result = await run(
      "remove",
      () => removeTenantIntegrationFn({ data: { tenantId, provider: provider.code } }),
      "Não foi possível remover.",
    );
    setConfirmRemove(false);
    if (!result) return;
    onState(result);
    setTest(null);
    setSync(null);
    setForm({ user: "", password: "", wsdlUrl: "" });
    toast.success("Integração removida. As credenciais foram apagadas do banco do cliente.");
  }

  return (
    <Section
      title={provider.label}
      description={`${provider.category} · ${provider.description}`}
      actions={
        <StatusPill tone={status.tone} dot>
          {status.label}
        </StatusPill>
      }
    >
      <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <form onSubmit={(event) => void submit(event)} className="grid gap-3 sm:grid-cols-2">
          {provider.fields.map((field) => {
            const id = `integration-${provider.code}-${field.key}`;
            const savedPassword = field.key === "password" && current?.hasPassword;
            return (
              <div key={field.key} className={field.key === "wsdlUrl" ? "sm:col-span-2" : ""}>
                <Label htmlFor={id} className="text-xs">
                  {field.label}
                </Label>
                <Input
                  id={id}
                  type={field.secret ? "password" : "text"}
                  autoComplete={field.secret ? "new-password" : "off"}
                  value={form[field.key]}
                  disabled={!canOperate || busy !== null}
                  placeholder={
                    savedPassword
                      ? "•••••••• (gravada; preencha só para trocar)"
                      : field.placeholder
                  }
                  onChange={(event) =>
                    setForm((previous) => ({ ...previous, [field.key]: event.target.value }))
                  }
                  className="mt-1.5 rounded-xl"
                />
                {field.help ? (
                  <p className="mt-1 text-[11px] text-muted-foreground">{field.help}</p>
                ) : null}
              </div>
            );
          })}

          {canOperate ? (
            <div className="flex flex-wrap justify-end gap-2 sm:col-span-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy !== null}
                onClick={() => void runTest()}
              >
                <PlugZap className="size-4" />
                {busy === "test" ? "Testando..." : "Testar conexão"}
              </Button>
              {active ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy !== null}
                  onClick={() => void save("inactive", "disable")}
                >
                  {busy === "disable" ? "Desativando..." : "Desativar"}
                </Button>
              ) : null}
              <Button type="submit" disabled={busy !== null}>
                {busy === "save" ? "Testando e salvando..." : active ? "Salvar" : "Salvar e ativar"}
              </Button>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground sm:col-span-2">
              Seu papel permite só consultar. Peça a um operador para alterar.
            </p>
          )}
        </form>

        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <Metric
              label="Última sincronização"
              value={current?.lastSyncedAt ? formatAgo(toEpoch(current.lastSyncedAt)) : "—"}
              hint={current?.sync?.source === "cron" ? "pelo agendamento" : undefined}
            />
            <Metric
              label="Veículos na Sascar"
              value={current?.sync?.trackerVehicles?.toString() ?? "—"}
            />
            <Metric
              label="Ligados no TMS"
              value={fleet ? `${fleet.linked} de ${fleet.plates.length}` : "—"}
              hint="veículos do cliente com rastreador"
            />
            <Metric
              label="Com posição"
              value={fleet ? String(fleet.withPosition) : "—"}
              hint={
                fleet?.lastPositionAt
                  ? `mais recente ${formatAgo(toEpoch(fleet.lastPositionAt))}`
                  : undefined
              }
            />
          </div>
          {current?.lastError ? (
            <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              Último erro: {current.lastError}
            </p>
          ) : null}
          {current?.hasPassword ? (
            <p className="text-[11px] text-muted-foreground">
              Credenciais gravadas
              {current.credentialsUpdatedAt
                ? ` em ${formatDateTime(toEpoch(current.credentialsUpdatedAt))}`
                : ""}
              {current.credentialsUpdatedBy ? ` por ${current.credentialsUpdatedBy}` : ""}.
            </p>
          ) : null}
          <p className="text-[11px] text-muted-foreground">
            Alimenta no TMS: {provider.feeds.join(" · ")}.
          </p>
          {canOperate && current ? (
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={busy !== null || !active}
                onClick={() => void syncNow()}
              >
                <RefreshCw className={busy === "sync" ? "size-4 animate-spin" : "size-4"} />
                {busy === "sync" ? "Sincronizando..." : "Sincronizar agora"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy !== null}
                onClick={() => setConfirmRemove(true)}
              >
                <Trash2 className="size-4" />
                Remover
              </Button>
            </div>
          ) : null}
          {sync ? (
            <p
              className={
                sync.ok
                  ? "rounded-xl border border-success/30 bg-success/5 px-3 py-2 text-xs"
                  : "rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
              }
            >
              {sync.message}
              {sync.ok && sync.trackerVehicles !== null
                ? ` Sascar: ${sync.trackerVehicles} veículo(s); ligados no TMS: ${sync.linkedVehicles ?? 0}.`
                : ""}
            </p>
          ) : null}
        </div>
      </div>

      {test ? (
        <div className="mt-4">
          <TestResult result={test} />
        </div>
      ) : null}

      <Dialog open={confirmRemove} onOpenChange={setConfirmRemove}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remover a integração {provider.label}?</DialogTitle>
            <DialogDescription>
              O TMS do cliente para de receber posições e as credenciais são apagadas do banco dele.
              As posições já recebidas continuam. A ação fica na auditoria com o seu nome.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setConfirmRemove(false)}
              disabled={busy !== null}
            >
              Cancelar
            </Button>
            <Button onClick={() => void remove()} disabled={busy !== null}>
              {busy === "remove" ? "Removendo..." : "Remover"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Section>
  );
}

/** Aba "Integrações" da ficha do cliente: uma seção por fornecedor do catálogo. */
export function ClientIntegrationsTab({
  tenantId,
  canOperate,
}: {
  tenantId: string;
  canOperate: boolean;
}) {
  const queryClient = useQueryClient();
  const queryKey = ["clients", "integrations", tenantId];
  const query = useQuery({
    queryKey,
    queryFn: () => listTenantIntegrationsFn({ data: { tenantId } }),
  });

  if (query.isLoading) return <LoadingBlock label="Carregando integrações..." />;
  if (query.isError || !query.data) {
    return <ErrorBlock error={query.error} onRetry={() => void query.refetch()} />;
  }

  return (
    <div className="grid gap-4">
      {integrationProviders.map((provider) => (
        <ProviderCard
          key={provider.code}
          tenantId={tenantId}
          provider={provider}
          state={query.data}
          canOperate={canOperate}
          onState={(next) => queryClient.setQueryData(queryKey, next)}
        />
      ))}
    </div>
  );
}
