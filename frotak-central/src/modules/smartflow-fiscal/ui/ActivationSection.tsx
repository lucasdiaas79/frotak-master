import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, BellRing, CheckCircle2, Power, PowerOff, XCircle } from "lucide-react";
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
import { ErrorBlock, LoadingBlock } from "@/modules/control-panel/ui/shared";
import { Section } from "@/modules/tenants/ui/client-ui";
import {
  activationResultMessage,
  activationView,
  deactivationResultMessage,
  stageLabel,
  type ActivationReport,
} from "@/modules/smartflow-fiscal/domain/operations";
import {
  activateSmartflowFn,
  deactivateSmartflowFn,
  loadSmartflowActivationFn,
} from "@/modules/smartflow-fiscal/server";
import { Notice } from "@/modules/smartflow-fiscal/ui/fiscal-ui";
import { useFiscalAction } from "@/modules/smartflow-fiscal/ui/use-fiscal-action";

const PENDING_SHOWN = 8;

/**
 * Ativação conferida (demanda 46, D82 e D83): o SmartFlow só liga daqui, com a empresa emitente,
 * a Focus NF testada, o certificado válido e quem recebe os alertas. Os fretes em andamento
 * terminam no fluxo antigo.
 */
export function ActivationSection({
  tenantId,
  canOperate,
}: {
  tenantId: string;
  canOperate: boolean;
}) {
  const queryClient = useQueryClient();
  const queryKey = ["clients", "smartflow-activation", tenantId];
  const query = useQuery({
    queryKey,
    queryFn: () => loadSmartflowActivationFn({ data: { tenantId } }),
  });
  const [confirm, setConfirm] = useState<"activate" | "deactivate" | null>(null);
  const { busy, run } = useFiscalAction();

  if (query.isLoading) return <LoadingBlock label="Conferindo a ativação..." />;
  if (query.isError || !query.data) {
    return <ErrorBlock error={query.error} onRetry={() => void query.refetch()} />;
  }

  const report = query.data;
  const view = activationView(report);
  const tone = view.state === "ligado" ? "success" : view.state === "bloqueado" ? "danger" : "info";

  function refreshAround(next: ActivationReport) {
    queryClient.setQueryData(queryKey, next);
    void queryClient.invalidateQueries({ queryKey: ["clients", "smartflow-fiscal", tenantId] });
    void queryClient.invalidateQueries({ queryKey: ["clients", "smartflow-monitor", tenantId] });
    void queryClient.invalidateQueries({ queryKey: ["clients", "list"] });
  }

  async function activate() {
    const outcome = await run(
      "activate",
      () => activateSmartflowFn({ data: { tenantId } }),
      "Não foi possível ligar o SmartFlow.",
    );
    setConfirm(null);
    if (!outcome) {
      void query.refetch();
      return;
    }
    refreshAround(outcome);
    toast.success(activationResultMessage(outcome));
  }

  async function deactivate() {
    const outcome = await run(
      "deactivate",
      () => deactivateSmartflowFn({ data: { tenantId } }),
      "Não foi possível desligar o SmartFlow.",
    );
    setConfirm(null);
    if (!outcome) return;
    refreshAround(outcome);
    toast.success(deactivationResultMessage(outcome));
  }

  const pendingCount = report.pendingLegacy.length;

  return (
    <Section
      title="Ativação do SmartFlow"
      description="O SmartFlow só liga com a configuração conferida. Quem liga e desliga fica registrado."
      actions={
        <StatusPill tone={tone} dot>
          <span data-activation-status>{view.title}</span>
        </StatusPill>
      }
    >
      <div
        className="grid gap-3"
        data-smartflow-activation
        data-activation-state={view.state}
        data-activation-problems={String(report.problems.length)}
        data-activation-warnings={String(report.warnings.length)}
      >
        <p className="text-xs text-muted-foreground" data-activation-hint>
          {view.hint}
        </p>

        {report.problems.length ? (
          <Notice tone="danger" data-activation-problem-list={String(report.problems.length)}>
            <p className="flex items-center gap-2 font-semibold">
              <XCircle className="size-3.5 shrink-0" />
              Falta para ligar:
            </p>
            <ul className="mt-1 space-y-1 pl-5">
              {report.problems.map((item) => (
                <li key={item.code} className="list-disc" data-activation-problem={item.code}>
                  {item.message}
                </li>
              ))}
            </ul>
          </Notice>
        ) : null}

        {report.warnings.length ? (
          <Notice tone="warning" data-activation-warning-list={String(report.warnings.length)}>
            <p className="flex items-center gap-2 font-semibold">
              <AlertTriangle className="size-3.5 shrink-0 text-warning" />
              Avisos (não impedem):
            </p>
            <ul className="mt-1 space-y-1 pl-5">
              {report.warnings.map((item) => (
                <li key={item.code} className="list-disc" data-activation-warning={item.code}>
                  {item.message}
                </li>
              ))}
            </ul>
          </Notice>
        ) : null}

        {!report.problems.length && !report.warnings.length && !report.moduleEnabled ? (
          <Notice tone="success" data-activation-clear>
            <p className="flex items-center gap-2 font-medium">
              <CheckCircle2 className="size-3.5 shrink-0 text-success" />
              Empresa emitente, Focus NF, ANTT e alertas conferidos.
            </p>
          </Notice>
        ) : null}

        <p
          className="flex items-center gap-2 text-xs text-muted-foreground"
          data-activation-recipients={String(report.alertRecipients)}
        >
          <BellRing className="size-3.5 shrink-0" />
          {report.alertRecipients === 1
            ? "Os alertas vão para 1 dono ou administrador do cliente."
            : `Os alertas vão para ${report.alertRecipients} donos e administradores do cliente.`}
        </p>

        {!report.moduleEnabled && pendingCount ? (
          <div
            className="rounded-xl border border-border bg-background/40 p-3 text-xs"
            data-activation-pending={String(pendingCount)}
          >
            <p className="font-semibold">
              {pendingCount === 1
                ? "1 frete em andamento termina no fluxo antigo"
                : `${pendingCount} fretes em andamento terminam no fluxo antigo`}
            </p>
            <p className="mt-0.5 text-muted-foreground">
              CT-e, CIOT e MDF-e deles seguem pelos anexos, como hoje. Só os fretes novos usam o
              SmartFlow.
            </p>
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {report.pendingLegacy.slice(0, PENDING_SHOWN).map((item) => (
                <li
                  key={item.freightId}
                  className="rounded-full border border-border px-2 py-0.5"
                  data-activation-pending-freight={item.freightId}
                  title={stageLabel(item.stage)}
                >
                  <span className="font-semibold">{item.plate ?? "Sem placa"}</span>
                  <span className="text-muted-foreground"> · {stageLabel(item.stage)}</span>
                </li>
              ))}
              {pendingCount > PENDING_SHOWN ? (
                <li className="px-1 py-0.5 text-muted-foreground">
                  e mais {pendingCount - PENDING_SHOWN}
                </li>
              ) : null}
            </ul>
          </div>
        ) : null}

        {report.moduleEnabled && report.legacyFreights ? (
          <p className="text-xs text-muted-foreground" data-activation-legacy>
            {report.legacyFreights === 1
              ? "1 frete segue no fluxo antigo desde a ativação."
              : `${report.legacyFreights} fretes seguem no fluxo antigo desde a ativação.`}
          </p>
        ) : null}

        {canOperate ? (
          <div className="flex flex-wrap gap-2">
            {report.moduleEnabled ? (
              <Button
                type="button"
                variant="outline"
                disabled={busy !== null}
                onClick={() => setConfirm("deactivate")}
                data-activation-off
              >
                <PowerOff className="size-4" />
                Desligar SmartFlow
              </Button>
            ) : (
              <Button
                type="button"
                disabled={busy !== null || report.problems.length > 0}
                onClick={() => setConfirm("activate")}
                data-activation-on
              >
                <Power className="size-4" />
                Ligar SmartFlow
              </Button>
            )}
          </div>
        ) : null}
      </div>

      <Dialog open={confirm === "activate"} onOpenChange={(open) => !open && setConfirm(null)}>
        <DialogContent data-activation-confirm="activate">
          <DialogHeader>
            <DialogTitle>Ligar o SmartFlow para este cliente?</DialogTitle>
            <DialogDescription>
              Os fretes novos passam a emitir CT-e e MDF-e pela Focus NF e o CIOT pela ANTT, com o
              pacote do motorista e a liberação da viagem.
              {pendingCount
                ? ` ${pendingCount === 1 ? "1 frete em andamento termina" : `${pendingCount} fretes em andamento terminam`} no fluxo antigo.`
                : ""}
            </DialogDescription>
          </DialogHeader>
          {report.warnings.length ? (
            <ul className="space-y-1 pl-5 text-xs text-muted-foreground">
              {report.warnings.map((item) => (
                <li key={item.code} className="list-disc">
                  {item.message}
                </li>
              ))}
            </ul>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(null)} disabled={busy !== null}>
              Cancelar
            </Button>
            <Button
              onClick={() => void activate()}
              disabled={busy !== null}
              data-activation-confirm-on
            >
              {busy === "activate" ? "Ligando..." : "Ligar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirm === "deactivate"} onOpenChange={(open) => !open && setConfirm(null)}>
        <DialogContent data-activation-confirm="deactivate">
          <DialogHeader>
            <DialogTitle>Desligar o SmartFlow?</DialogTitle>
            <DialogDescription>
              Nada é apagado: os documentos emitidos continuam nos fretes e o que já está na Focus
              NF e na ANTT continua chegando. Os fretes voltam ao fluxo de anexos.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(null)} disabled={busy !== null}>
              Cancelar
            </Button>
            <Button
              onClick={() => void deactivate()}
              disabled={busy !== null}
              data-activation-confirm-off
            >
              {busy === "deactivate" ? "Desligando..." : "Desligar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Section>
  );
}
