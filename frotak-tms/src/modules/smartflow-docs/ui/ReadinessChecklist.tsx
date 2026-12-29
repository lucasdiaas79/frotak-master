import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  CircleDashed,
  ClipboardCheck,
  Loader2,
  RefreshCw,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  ISSUABLE_DOCS,
  ISSUABLE_LABEL,
  type CorrectionTarget,
  type IssuableDoc,
  type ReadinessItem,
  type ReadinessReport,
  type ReadinessStatus,
} from "@/modules/smartflow-docs/domain/readiness";
import type { DocTone } from "@/modules/smartflow-docs/domain/microstatus";
import {
  CadastroFiscalDialog,
  type FiscalTarget,
} from "@/modules/smartflow-docs/ui/CadastroFiscalDialog";
import { DOC_TONE_CLASS } from "@/modules/smartflow-docs/ui/tone";
import { useSmartflowReadiness } from "@/modules/smartflow-docs/ui/useSmartflowReadiness";

const STATUS_TONE: Record<ReadinessStatus, DocTone> = {
  ok: "success",
  missing: "warning",
  invalid: "danger",
  pending: "info",
  warning: "muted",
};

const STATUS_LABEL: Record<ReadinessStatus, string> = {
  ok: "Válido",
  missing: "Falta",
  invalid: "Inválido",
  pending: "Aguardando",
  warning: "Aviso",
};

function StatusIcon({ status }: { status: ReadinessStatus }) {
  const className = "mt-0.5 size-4 shrink-0";
  if (status === "ok") return <CheckCircle2 className={cn(className, "text-success")} />;
  if (status === "invalid") return <XCircle className={cn(className, "text-destructive")} />;
  if (status === "missing") return <AlertTriangle className={cn(className, "text-warning")} />;
  if (status === "pending") {
    return <CircleDashed className={cn(className, "text-blue-600 dark:text-blue-300")} />;
  }
  return <AlertTriangle className={cn(className, "text-muted-foreground")} />;
}

interface Group {
  key: string;
  subject: string;
  items: ReadinessItem[];
  target: CorrectionTarget | null;
  problems: number;
}

function groupItems(items: readonly ReadinessItem[]): Group[] {
  const groups = new Map<string, Group>();
  for (const item of items) {
    const key = `${item.group}|${item.subject}`;
    const group = groups.get(key) ?? {
      key,
      subject: item.subject,
      items: [],
      target: null,
      problems: 0,
    };
    group.items.push(item);
    if (item.status === "missing" || item.status === "invalid") {
      group.problems += 1;
      group.target ??= item.target;
    }
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** Abre o cadastro certo: o proprietario que ja existe, ou o veiculo para escolher um. */
function fiscalTargetOf(target: CorrectionTarget | null): {
  targets: FiscalTarget[];
  focusField: string | null;
} | null {
  if (!target || target.kind === "central" || target.kind === "freight") return null;
  if (target.kind === "owner") {
    return target.ownerId
      ? { targets: [{ kind: "owner", id: target.ownerId }], focusField: null }
      : { targets: [{ kind: target.unitKind, id: target.unitId }], focusField: "ownerId" };
  }
  return { targets: [{ kind: target.kind, id: target.id }], focusField: null };
}

function docSummary(report: ReadinessReport, doc: IssuableDoc) {
  const state = report.docs[doc];
  if (!state.required) return { label: "Não exigido", tone: "muted" as DocTone };
  if (doc === "ciot" && report.ciotRoute.mode === "manual") {
    return {
      label: report.ciotRoute.ipef ? "Registro manual (IPEF)" : "Registro manual",
      tone: "muted" as DocTone,
    };
  }
  if (state.canIssue) return { label: "Liberado", tone: "success" as DocTone };
  const cadastro = state.blockers.filter((item) => item.status !== "pending").length;
  if (cadastro === 0) return { label: "Aguardando etapa anterior", tone: "info" as DocTone };
  return {
    label: `${cadastro} ${cadastro === 1 ? "pendência" : "pendências"}`,
    tone: "warning" as DocTone,
  };
}

/**
 * Checklist de prontidao documental (demanda 07): o que falta e o que esta invalido, por cadastro,
 * com a correcao explicita no cadastro mestre. A emissao usa a mesma regra (D34).
 */
export function ReadinessChecklist({
  freightId,
  tenantId,
  canPrepare,
}: {
  freightId: string;
  tenantId: string;
  canPrepare: boolean;
}) {
  const readiness = useSmartflowReadiness(freightId, tenantId, true);
  const [editing, setEditing] = useState<{
    targets: FiscalTarget[];
    focusField: string | null;
  } | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const report = readiness.report;
  const groups = useMemo(() => (report ? groupItems(report.items) : []), [report]);

  if (readiness.error && !report) {
    return (
      <div className="rounded-2xl border border-destructive/25 bg-destructive/10 p-3 text-[12px] text-destructive">
        Não foi possível conferir a prontidão: {readiness.error}
      </div>
    );
  }
  if (!report) {
    return (
      <p className="inline-flex items-center gap-2 text-[12px] text-muted-foreground">
        <Loader2 className="size-3.5 animate-spin" /> Conferindo os dados para emissão...
      </p>
    );
  }

  const issues = report.counts.missing + report.counts.invalid;

  return (
    <div data-smartflow-readiness className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ClipboardCheck className="size-4 text-primary" />
          <h3 className="text-[13px] font-bold text-foreground">Prontidão para emissão</h3>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={readiness.reload}
          aria-label="Conferir de novo"
          disabled={readiness.loading}
        >
          <RefreshCw className={cn("size-3.5", readiness.loading && "animate-spin")} />
          Conferir de novo
        </Button>
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        {ISSUABLE_DOCS.map((doc) => {
          const summary = docSummary(report, doc);
          return (
            <div
              key={doc}
              data-readiness-doc={doc}
              data-can-issue={String(report.docs[doc].canIssue)}
              className="flex items-center justify-between gap-2 rounded-2xl border border-border bg-surface-2/45 px-3 py-2"
            >
              <span className="text-[12px] font-bold text-foreground">{ISSUABLE_LABEL[doc]}</span>
              <Badge className={cn("px-2 py-0.5 text-[9px]", DOC_TONE_CLASS[summary.tone])}>
                {summary.label}
              </Badge>
            </div>
          );
        })}
      </div>

      {report.ciotRoute.mode === "manual" && (
        <p
          data-readiness-ciot-route="manual"
          className="rounded-2xl border border-border bg-muted/40 px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground"
        >
          {report.ciotRoute.reason}
        </p>
      )}

      <p className="text-[11.5px] text-muted-foreground" data-readiness-counts>
        {issues > 0
          ? `${issues} ${issues === 1 ? "dado para corrigir" : "dados para corrigir"}`
          : "Nenhum dado de cadastro pendente"}
        {report.counts.warning > 0
          ? ` · ${report.counts.warning} ${report.counts.warning === 1 ? "aviso" : "avisos"}`
          : ""}
        {` · ${report.counts.ok} ${report.counts.ok === 1 ? "válido" : "válidos"}`}
      </p>

      <div className="space-y-2">
        {groups.map((group) => {
          const allOk = group.items.every((item) => item.status === "ok");
          const open = expanded[group.key] ?? !allOk;
          const correction = canPrepare ? fiscalTargetOf(group.target) : null;
          return (
            <div
              key={group.key}
              data-readiness-group={group.key}
              className={cn(
                "rounded-2xl border bg-surface-2/45",
                group.problems > 0 ? "border-warning/35" : "border-border",
              )}
            >
              <div className="flex items-center justify-between gap-2 px-3 py-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-auto min-w-0 justify-start gap-2 px-1 py-1 text-left"
                  aria-expanded={open}
                  onClick={() => setExpanded((current) => ({ ...current, [group.key]: !open }))}
                >
                  <ChevronDown
                    className={cn("size-3.5 shrink-0 transition", open ? "" : "-rotate-90")}
                  />
                  <span className="truncate text-[12.5px] font-bold text-foreground">
                    {group.subject}
                  </span>
                  <span className="shrink-0 text-[11px] font-normal text-muted-foreground">
                    {allOk
                      ? "tudo válido"
                      : group.problems > 0
                        ? `${group.problems} ${group.problems === 1 ? "pendência" : "pendências"}`
                        : `${group.items.filter((item) => item.status === "ok").length} de ${group.items.length}`}
                  </span>
                </Button>
                {correction && (
                  <Button
                    variant="outline"
                    size="sm"
                    data-readiness-fix={group.key}
                    onClick={() => setEditing(correction)}
                  >
                    Corrigir
                  </Button>
                )}
              </div>
              {open && (
                <ul className="space-y-1 border-t border-border px-3 py-2">
                  {group.items.map((item) => (
                    <li
                      key={item.id}
                      data-readiness-item={item.id}
                      data-status={item.status}
                      className="flex gap-2.5 py-1"
                    >
                      <StatusIcon status={item.status} />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <span className="text-[12px] font-semibold text-foreground">
                            {item.label}
                          </span>
                          <span
                            className={cn(
                              "rounded-full border px-1.5 text-[9px] font-bold uppercase tracking-wide",
                              DOC_TONE_CLASS[STATUS_TONE[item.status]],
                            )}
                          >
                            {STATUS_LABEL[item.status]}
                          </span>
                          <span className="text-[10.5px] text-muted-foreground">
                            {item.docs.map((doc) => ISSUABLE_LABEL[doc]).join(" · ")}
                          </span>
                        </div>
                        <p className="text-[11.5px] leading-relaxed text-muted-foreground">
                          {item.message}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>

      {!canPrepare && issues > 0 && (
        <p className="text-[11.5px] text-muted-foreground">
          Seu perfil só consulta. Peça a quem prepara os documentos para corrigir os cadastros.
        </p>
      )}

      {editing && (
        <CadastroFiscalDialog
          open
          onOpenChange={(value) => !value && setEditing(null)}
          targets={editing.targets}
          focusField={editing.focusField}
          tenantId={tenantId}
          freightId={freightId}
          onSaved={readiness.reload}
        />
      )}
    </div>
  );
}
