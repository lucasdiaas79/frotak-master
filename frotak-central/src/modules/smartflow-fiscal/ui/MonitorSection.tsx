import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, BellRing, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import { StatusPill } from "@/components/kit/ui-kit";
import { Button } from "@/components/ui/button";
import { ErrorBlock, LoadingBlock } from "@/modules/control-panel/ui/shared";
import { Section } from "@/modules/tenants/ui/client-ui";
import {
  MONITOR_WINDOWS,
  alertLabel,
  alertResolutionText,
  formatMs,
  operationLabel,
  outcomeLabel,
  outcomeTone,
  providerName,
  shortId,
  statsView,
  type MonitorAttempt,
  type MonitorSnapshot,
  type SmartflowAlert,
} from "@/modules/smartflow-fiscal/domain/operations";
import { loadSmartflowMonitorFn, resolveSmartflowAlertFn } from "@/modules/smartflow-fiscal/server";
import { Notice } from "@/modules/smartflow-fiscal/ui/fiscal-ui";
import { AttemptRow } from "@/modules/smartflow-fiscal/ui/AttemptRow";
import { TraceSearch } from "@/modules/smartflow-fiscal/ui/TraceSearch";
import { useFiscalAction, when } from "@/modules/smartflow-fiscal/ui/use-fiscal-action";

/**
 * Monitoramento (demanda 44, D81): chamadas à Focus NF e à ANTT, alertas e falhas recentes, e a
 * busca do suporte. Só metadados: nenhum dado do frete ou resposta do fornecedor aparece aqui.
 */
export function MonitorSection({
  tenantId,
  canOperate,
}: {
  tenantId: string;
  canOperate: boolean;
}) {
  const [hours, setHours] = useState<24 | 168>(24);
  const [traceInput, setTraceInput] = useState("");
  const [traceSubmitted, setTraceSubmitted] = useState("");
  const traceNow = (value: string) => {
    setTraceInput(value);
    setTraceSubmitted(value);
  };
  const query = useQuery({
    queryKey: ["clients", "smartflow-monitor", tenantId, hours],
    queryFn: () => loadSmartflowMonitorFn({ data: { tenantId, hours } }),
    refetchInterval: 60_000,
  });

  return (
    <Section
      title="Monitoramento"
      description="Chamadas à Focus NF e à ANTT, alertas e falhas recentes. Só os dados técnicos: nada do frete nem das respostas aparece aqui."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex rounded-full border border-border bg-background/40 p-0.5"
            role="group"
            aria-label="Janela do monitoramento"
          >
            {MONITOR_WINDOWS.map((option) => {
              const selected = option.hours === hours;
              return (
                <button
                  key={option.hours}
                  type="button"
                  aria-pressed={selected}
                  data-monitor-window={String(option.hours)}
                  disabled={selected}
                  onClick={() => setHours(option.hours)}
                  className={
                    selected
                      ? "rounded-full bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground"
                      : "rounded-full px-3 py-1 text-xs text-muted-foreground hover:text-foreground"
                  }
                >
                  {option.label}
                </button>
              );
            })}
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
            aria-label="Atualizar o monitoramento"
            data-monitor-refresh
          >
            <RefreshCw className={query.isFetching ? "size-3.5 animate-spin" : "size-3.5"} />
            Atualizar
          </Button>
        </div>
      }
    >
      {query.isLoading ? (
        <LoadingBlock label="Carregando o monitoramento..." />
      ) : query.isError || !query.data ? (
        <ErrorBlock error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <MonitorBody
          tenantId={tenantId}
          snapshot={query.data}
          canOperate={canOperate}
          onTrace={traceNow}
        />
      )}
      <TraceSearch
        tenantId={tenantId}
        input={traceInput}
        submitted={traceSubmitted}
        onInput={setTraceInput}
        onSubmit={setTraceSubmitted}
      />
    </Section>
  );
}

function MonitorBody({
  tenantId,
  snapshot,
  canOperate,
  onTrace,
}: {
  tenantId: string;
  snapshot: MonitorSnapshot;
  canOperate: boolean;
  onTrace: (value: string) => void;
}) {
  const openAlerts = snapshot.alerts.filter((alert) => !alert.resolvedAt);
  const windowLabel = MONITOR_WINDOWS.find((item) => item.hours === snapshot.hours)?.label;
  return (
    <div
      className="grid gap-4"
      data-smartflow-monitor
      data-monitor-hours={String(snapshot.hours)}
      data-monitor-open-alerts={String(openAlerts.length)}
    >
      <p className="text-[11px] text-muted-foreground">
        Janela de {windowLabel ?? `${snapshot.hours} horas`} · atualizado{" "}
        {when(snapshot.generatedAt)}
      </p>

      {snapshot.providers.length ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {snapshot.providers.map((stats) => {
            const view = statsView(stats);
            return (
              <div
                key={stats.provider}
                className="rounded-xl border border-border bg-background/40 p-3"
                data-monitor-provider={stats.provider}
                data-total={String(stats.total)}
                data-technical={String(stats.technical)}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="flex items-center gap-1.5 text-sm font-semibold">
                    <Activity className="size-3.5 text-primary" />
                    {providerName(stats.provider)}
                  </p>
                  <StatusPill tone={view.tone} dot>
                    {view.rateLabel}
                  </StatusPill>
                </div>
                <p className="mt-2 text-xs">
                  <strong>{stats.total}</strong> chamada(s) · {stats.success} sucesso ·{" "}
                  {stats.pending} pendente · {stats.business} recusa ·{" "}
                  <span className={stats.technical ? "font-semibold text-destructive" : undefined}>
                    {stats.technical} erro técnico
                  </span>
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">Tempo: {view.latency}</p>
                {stats.lastAt ? (
                  <p className="text-[11px] text-muted-foreground">
                    Última chamada {when(stats.lastAt)}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : (
        <Notice tone="info" data-monitor-empty>
          Nenhuma chamada à Focus NF ou à ANTT nesta janela.
        </Notice>
      )}

      {snapshot.operations.length ? (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full min-w-[560px] text-xs" data-monitor-operations>
            <thead className="bg-background/60 text-left text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Operação</th>
                <th className="px-3 py-2 text-right font-medium">Chamadas</th>
                <th className="px-3 py-2 text-right font-medium">Sucesso</th>
                <th className="px-3 py-2 text-right font-medium">Recusa</th>
                <th className="px-3 py-2 text-right font-medium">Erro técnico</th>
                <th className="px-3 py-2 text-right font-medium">Mediana · p95</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.operations.map((stats) => (
                <tr
                  key={`${stats.provider}:${stats.docType ?? ""}:${stats.operation ?? ""}`}
                  className="border-t border-border/70"
                  data-monitor-operation={`${stats.provider}:${stats.docType ?? "-"}:${stats.operation ?? "-"}`}
                  data-total={String(stats.total)}
                >
                  <td className="px-3 py-2">
                    <span className="font-medium">
                      {operationLabel(stats.operation, stats.docType)}
                    </span>
                    <span className="text-muted-foreground"> · {providerName(stats.provider)}</span>
                  </td>
                  <td className="px-3 py-2 text-right">{stats.total}</td>
                  <td className="px-3 py-2 text-right">{stats.success + stats.pending}</td>
                  <td className="px-3 py-2 text-right">{stats.business}</td>
                  <td
                    className={
                      stats.technical
                        ? "px-3 py-2 text-right font-semibold text-destructive"
                        : "px-3 py-2 text-right"
                    }
                  >
                    {stats.technical}
                  </td>
                  <td className="px-3 py-2 text-right text-muted-foreground">
                    {formatMs(stats.p50)} · {formatMs(stats.p95)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <AlertList tenantId={tenantId} alerts={snapshot.alerts} canOperate={canOperate} />

      <FailureList failures={snapshot.failures} onTrace={onTrace} />
    </div>
  );
}

function AlertList({
  tenantId,
  alerts,
  canOperate,
}: {
  tenantId: string;
  alerts: SmartflowAlert[];
  canOperate: boolean;
}) {
  const queryClient = useQueryClient();
  const { busy, run } = useFiscalAction();

  async function resolve(alert: SmartflowAlert) {
    const done = await run(
      alert.id,
      () => resolveSmartflowAlertFn({ data: { tenantId, alertId: alert.id } }),
      "Não foi possível encerrar o alerta.",
    );
    void queryClient.invalidateQueries({ queryKey: ["clients", "smartflow-monitor", tenantId] });
    if (done) toast.success("Alerta encerrado. Se o problema voltar, um alerta novo é aberto.");
  }

  return (
    <div className="grid gap-2" data-monitor-alerts={String(alerts.length)}>
      <p className="flex items-center gap-1.5 text-xs font-semibold">
        <BellRing className="size-3.5" />
        Alertas
      </p>
      {alerts.length ? (
        <ul className="grid gap-2">
          {alerts.map((alert) => {
            const resolution = alertResolutionText(alert);
            return (
              <li
                key={alert.id}
                className="rounded-xl border border-border bg-background/40 p-3 text-xs"
                data-monitor-alert={alert.id}
                data-alert-code={alert.code}
                data-alert-open={alert.resolvedAt ? "false" : "true"}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusPill
                        tone={
                          alert.resolvedAt
                            ? "neutral"
                            : alert.severity === "critico"
                              ? "danger"
                              : "warning"
                        }
                        dot
                      >
                        {alertLabel(alert.code)}
                      </StatusPill>
                      {alert.provider ? (
                        <span className="text-muted-foreground">
                          {providerName(alert.provider)}
                        </span>
                      ) : null}
                      {alert.plate ? <span className="font-semibold">{alert.plate}</span> : null}
                    </div>
                    <p className="mt-1.5">{alert.message}</p>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      Aberto {when(alert.openedAt)} · visto {when(alert.lastSeenAt)} ·{" "}
                      {alert.occurrences} ocorrência(s) ·{" "}
                      {alert.notified === 1
                        ? "1 pessoa avisada"
                        : `${alert.notified} pessoas avisadas`}
                    </p>
                    {resolution ? (
                      <p className="mt-0.5 text-[11px] text-muted-foreground" data-alert-resolution>
                        {resolution} {when(alert.resolvedAt)}.
                      </p>
                    ) : null}
                  </div>
                  {canOperate && !alert.resolvedAt ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy !== null}
                      onClick={() => void resolve(alert)}
                      data-alert-resolve={alert.id}
                    >
                      {busy === alert.id ? "Encerrando..." : "Encerrar"}
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground" data-monitor-no-alerts>
          Nenhum alerta nesta janela.
        </p>
      )}
    </div>
  );
}

function FailureList({
  failures,
  onTrace,
}: {
  failures: MonitorAttempt[];
  onTrace: (value: string) => void;
}) {
  return (
    <div className="grid gap-2" data-monitor-failures={String(failures.length)}>
      <p className="text-xs font-semibold">Falhas recentes</p>
      {failures.length ? (
        <ul className="grid gap-2">
          {failures.map((attempt) => (
            <AttemptRow key={attempt.id} attempt={attempt} onTrace={onTrace} />
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">Nenhuma falha nesta janela.</p>
      )}
    </div>
  );
}
