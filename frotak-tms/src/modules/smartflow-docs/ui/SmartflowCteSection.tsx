import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  Download,
  FileCheck2,
  FilePenLine,
  Loader2,
  RefreshCw,
  Send,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  consultSmartflowCte,
  getSmartflowCte,
  openSmartflowCteFile,
} from "@/modules/smartflow-docs/container";
import { canSmartflow, type SmartflowAccess } from "@/modules/smartflow-docs/domain/access";
import {
  CTE_CONSULT_COOLDOWN_MS,
  CTE_OPERATION_LABEL,
  CTE_STATUS_LABEL,
  CTE_SYNC_SOURCE_LABEL,
  cteActions,
  cteSummary,
  currentCte,
  previousCtes,
  type CteAttempt,
  type CteDocument,
  type CteSnapshot,
  type CteStatus,
} from "@/modules/smartflow-docs/domain/cte";
import { formatAccessKey } from "@/modules/smartflow-docs/domain/documents";
import type { DocTone } from "@/modules/smartflow-docs/domain/microstatus";
import {
  CteCancelDialog,
  CteConferenceDialog,
  CteCorrectionDialog,
} from "@/modules/smartflow-docs/ui/CteDialogs";
import { DOC_TONE_CLASS, DOC_TONE_DOT } from "@/modules/smartflow-docs/ui/tone";
import { useSmartflowLive } from "@/modules/smartflow-docs/ui/useSmartflowLive";

const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "medium" });

function formatDate(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : dateTime.format(date);
}

const CTE_STATUS_TONE: Record<CteStatus, DocTone> = {
  pendente: "warning",
  processando: "info",
  autorizado: "success",
  rejeitado: "danger",
  denegado: "danger",
  cancelado: "muted",
};

const OUTCOME_LABEL: Record<CteAttempt["outcome"], { label: string; tone: DocTone }> = {
  sucesso: { label: "Sucesso", tone: "success" },
  pendente: { label: "Aguardando", tone: "info" },
  erro_negocio: { label: "Recusado", tone: "danger" },
  erro_tecnico: { label: "Falha técnica", tone: "warning" },
};

type FileSlot = { path: string; label: string; kind: "xml" | "pdf" | "cancelXml" | "cce" };

function filesOf(doc: CteDocument): FileSlot[] {
  const files: FileSlot[] = [];
  if (doc.xmlPath) files.push({ path: doc.xmlPath, label: "XML do CT-e", kind: "xml" });
  if (doc.pdfPath) files.push({ path: doc.pdfPath, label: "DACTE (PDF)", kind: "pdf" });
  if (doc.cancelXmlPath) {
    files.push({ path: doc.cancelXmlPath, label: "XML do cancelamento", kind: "cancelXml" });
  }
  return files;
}

async function openFile(path: string) {
  const result = await openSmartflowCteFile(path);
  if (!result.ok) {
    toast.error("Não foi possível abrir o arquivo", { description: result.message });
    return;
  }
  window.open(result.value, "_blank", "noopener,noreferrer");
}

/**
 * CT-e do frete (demandas 12 a 19): conferir e emitir, acompanhar a SEFAZ (aviso, consulta
 * automatica e "Consultar agora"), baixar XML e DACTE, cancelar e corrigir por carta de correcao.
 */
export function SmartflowCteSection({
  freightId,
  tenantId,
  access,
  onFill,
}: {
  freightId: string;
  tenantId: string;
  access: SmartflowAccess | null;
  /** "Preencher" de uma pendencia: leva ao campo no rascunho do CT-e. */
  onFill: (field: string) => void;
}) {
  const live = useSmartflowLive<CteSnapshot>(freightId, tenantId, true, getSmartflowCte);
  const snapshot = live.data;
  const doc = currentCte(snapshot);
  const previous = useMemo(() => previousCtes(snapshot), [snapshot]);
  const [now, setNow] = useState(() => Date.now());
  const [conferenceOpen, setConferenceOpen] = useState(false);
  const [cancelFor, setCancelFor] = useState<CteDocument | null>(null);
  const [correctFor, setCorrectFor] = useState<CteDocument | null>(null);
  const [consulting, setConsulting] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [previousOpen, setPreviousOpen] = useState(false);

  const permissions = {
    issue: canSmartflow(access, "smartflow.documents.issue"),
    cancel: canSmartflow(access, "smartflow.documents.cancel"),
    correct: canSmartflow(access, "smartflow.documents.correct"),
    audit: canSmartflow(access, "smartflow.audit.read"),
  };
  const actions = cteActions(doc, permissions, {
    nfeApproved: !!snapshot?.nfeReady,
    active: snapshot?.active ?? true,
    now,
  });

  // "Consultar agora" volta sozinho depois dos 15 segundos.
  useEffect(() => {
    if (!doc?.lastSyncedAt || doc.lastSyncSource !== "operador") return;
    const wait = CTE_CONSULT_COOLDOWN_MS - (Date.now() - Date.parse(doc.lastSyncedAt));
    if (wait <= 0) return;
    const timer = window.setTimeout(() => setNow(Date.now()), wait + 50);
    return () => window.clearTimeout(timer);
  }, [doc?.lastSyncedAt, doc?.lastSyncSource]);

  const corrections = useMemo(
    () => (snapshot?.corrections ?? []).filter((item) => item.documentId === doc?.id),
    [snapshot, doc?.id],
  );
  const attempts = snapshot?.attempts ?? [];

  async function consult() {
    if (!doc) return;
    setConsulting(true);
    const result = await consultSmartflowCte(doc.id);
    setConsulting(false);
    setNow(Date.now());
    if (!result.ok) {
      toast.error("Não foi possível consultar o CT-e", { description: result.message });
    } else {
      toast.success(
        result.value.changed
          ? `CT-e: ${CTE_STATUS_LABEL[result.value.status as CteStatus] ?? result.value.status}`
          : "Consulta feita: nada mudou",
      );
    }
    live.reload();
  }

  if (snapshot && !snapshot.required && !doc) {
    return (
      <div data-smartflow-cte-section data-cte-status="dispensado" className="space-y-2">
        <SectionTitle />
        <p className="rounded-2xl border border-border bg-muted/40 px-3 py-2 text-[12px] text-muted-foreground">
          O CT-e foi dispensado neste frete.
        </p>
      </div>
    );
  }

  return (
    <div
      id="smartflow-cte"
      data-smartflow-cte-section
      data-cte-status={doc?.status ?? (snapshot ? "nenhum" : "carregando")}
      className="space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <SectionTitle />
          {doc && (
            <Badge
              data-cte-badge={doc.status}
              className={cn("px-2 py-0.5 text-[10px]", DOC_TONE_CLASS[CTE_STATUS_TONE[doc.status]])}
            >
              {CTE_STATUS_LABEL[doc.status]}
            </Badge>
          )}
          {doc?.environment === "homologacao" && (
            <Badge className={cn("px-2 py-0.5 text-[10px]", DOC_TONE_CLASS.info)}>
              Homologação
            </Badge>
          )}
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={live.reload}
          aria-label="Atualizar o CT-e"
          disabled={live.loading}
        >
          <RefreshCw className={cn("size-3.5", live.loading && "animate-spin")} />
        </Button>
      </div>

      {live.error && !snapshot && (
        <p className="rounded-2xl border border-destructive/25 bg-destructive/10 p-3 text-[12px] text-destructive">
          Não foi possível carregar o CT-e: {live.error}
        </p>
      )}
      {!snapshot && !live.error && (
        <p className="inline-flex items-center gap-2 text-[12px] text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" /> Carregando o CT-e...
        </p>
      )}

      {snapshot && !doc && (
        <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface-2/45 p-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[12px] leading-relaxed text-muted-foreground">
            Nenhum CT-e emitido para este frete.
            {actions.blockedReason ? ` ${actions.blockedReason}` : ""}
          </p>
          {actions.emit && (
            <Button
              size="sm"
              className="self-start sm:self-auto"
              data-cte-action="emit"
              onClick={() => setConferenceOpen(true)}
            >
              <Send className="size-3.5" /> Conferir e emitir
            </Button>
          )}
        </div>
      )}

      {doc && (
        <CteStatusCard
          doc={doc}
          actions={actions}
          consulting={consulting}
          onConsult={() => void consult()}
          onEmit={() => setConferenceOpen(true)}
          onCancel={() => setCancelFor(doc)}
          onCorrect={() => setCorrectFor(doc)}
        />
      )}

      {corrections.length > 0 && (
        <div className="space-y-1.5" data-cte-corrections>
          <p className="label-tiny">Cartas de correção</p>
          <ul className="space-y-1.5">
            {corrections.map((item) => {
              const tone: DocTone =
                item.status === "autorizada"
                  ? "success"
                  : item.status === "rejeitada"
                    ? "danger"
                    : "info";
              return (
                <li
                  key={item.id}
                  data-cte-correction={item.status}
                  className="flex flex-col gap-1 rounded-2xl border border-border bg-surface-2/45 px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 text-[12px] leading-relaxed">
                    <p className="font-semibold text-foreground">
                      {item.sequence ? `Nº ${item.sequence} · ` : ""}
                      {item.label}
                    </p>
                    <p className="break-words text-muted-foreground">{item.value}</p>
                    <p className="text-[10.5px] text-muted-foreground">
                      {[item.requestedBy, formatDate(item.requestedAt)].filter(Boolean).join(" · ")}
                      {item.status === "rejeitada" && item.message ? ` · ${item.message}` : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Badge className={cn("px-2 py-0.5 text-[9px]", DOC_TONE_CLASS[tone])}>
                      {item.status === "autorizada"
                        ? "Autorizada"
                        : item.status === "rejeitada"
                          ? "Recusada"
                          : "Processando"}
                    </Badge>
                    {item.xmlPath && (
                      <Button
                        size="sm"
                        variant="outline"
                        data-cte-file="cce"
                        onClick={() => void openFile(item.xmlPath!)}
                      >
                        <Download className="size-3.5" /> XML
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {attempts.length > 0 && (
        <div className="rounded-2xl border border-border">
          <Button
            variant="ghost"
            size="sm"
            className="h-auto w-full justify-start gap-2 px-3 py-2 text-left"
            aria-expanded={historyOpen}
            data-cte-attempts-toggle
            onClick={() => setHistoryOpen((value) => !value)}
          >
            <ChevronDown
              className={cn("size-3.5 shrink-0 transition", historyOpen ? "" : "-rotate-90")}
            />
            <span className="text-[12.5px] font-bold text-foreground">Tentativas na Focus NF</span>
            <span className="text-[11px] font-normal text-muted-foreground">
              {attempts.length} {attempts.length === 1 ? "registro" : "registros"}
            </span>
          </Button>
          {historyOpen && (
            <ol className="max-h-[420px] space-y-1.5 overflow-y-auto border-t border-border p-2">
              {attempts.map((attempt) => (
                <AttemptRow key={attempt.id} attempt={attempt} audit={!!snapshot?.canAudit} />
              ))}
            </ol>
          )}
        </div>
      )}

      {previous.length > 0 && (
        <div className="rounded-2xl border border-border">
          <Button
            variant="ghost"
            size="sm"
            className="h-auto w-full justify-start gap-2 px-3 py-2 text-left"
            aria-expanded={previousOpen}
            onClick={() => setPreviousOpen((value) => !value)}
          >
            <ChevronDown
              className={cn("size-3.5 shrink-0 transition", previousOpen ? "" : "-rotate-90")}
            />
            <span className="text-[12.5px] font-bold text-foreground">CT-e anteriores</span>
            <span className="text-[11px] font-normal text-muted-foreground">{previous.length}</span>
          </Button>
          {previousOpen && (
            <ul className="space-y-1.5 border-t border-border p-2">
              {previous.map((item) => (
                <li
                  key={item.id}
                  data-cte-previous={item.status}
                  className="space-y-1 rounded-2xl bg-surface-2/45 px-3 py-2 text-[11.5px] text-muted-foreground"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">
                      {item.number ? `Nº ${item.number}` : `Ref. ${item.reference}`}
                    </span>
                    <Badge
                      className={cn(
                        "px-2 py-0.5 text-[9px]",
                        DOC_TONE_CLASS[CTE_STATUS_TONE[item.status]],
                      )}
                    >
                      {CTE_STATUS_LABEL[item.status]}
                    </Badge>
                  </div>
                  {item.accessKey && (
                    <p className="break-words font-mono text-[10px]">
                      {formatAccessKey(item.accessKey)}
                    </p>
                  )}
                  {item.cancelReason && <p>Motivo: {item.cancelReason}</p>}
                  {item.status === "denegado" && item.lastErrorMessage && (
                    <p>{item.lastErrorMessage}</p>
                  )}
                  {filesOf(item).length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {filesOf(item).map((file) => (
                        <Button
                          key={file.path}
                          size="sm"
                          variant="outline"
                          onClick={() => void openFile(file.path)}
                        >
                          <Download className="size-3.5" /> {file.label}
                        </Button>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <CteConferenceDialog
        open={conferenceOpen}
        freightId={freightId}
        previous={doc && (doc.status === "rejeitado" || doc.status === "pendente") ? doc : null}
        onOpenChange={setConferenceOpen}
        onFill={onFill}
        onIssued={(result) => {
          if (result.warning) {
            toast.warning("CT-e enviado sem resposta da Focus NF", {
              description: result.warning,
            });
          } else if (result.status === "rejeitado") {
            toast.error("A Focus NF recusou o CT-e", {
              description: "Veja o motivo no cartão do CT-e, corrija e envie de novo.",
            });
          } else if (result.status === "pendente") {
            toast.error("O CT-e não foi enviado", {
              description: "Veja o motivo no cartão do CT-e e tente de novo.",
            });
          } else {
            toast.success("CT-e enviado para a SEFAZ", {
              description: "A situação se atualiza sozinha.",
            });
          }
          live.reload();
        }}
      />
      <CteCancelDialog
        doc={cancelFor}
        onOpenChange={(open) => !open && setCancelFor(null)}
        onDone={(result) => {
          if (result.status === "cancelado") toast.success("CT-e cancelado");
          else if (result.refused) {
            toast.error("A SEFAZ recusou o cancelamento", {
              description: result.message ?? undefined,
            });
          } else {
            toast.warning("Cancelamento sem resposta", {
              description: result.message ?? undefined,
            });
          }
          live.reload();
        }}
      />
      <CteCorrectionDialog
        doc={correctFor}
        corrections={snapshot?.corrections ?? []}
        onOpenChange={(open) => !open && setCorrectFor(null)}
        onDone={(result) => {
          if (result.status === "autorizada") {
            toast.success(
              `Carta de correção ${result.sequence ? `nº ${result.sequence} ` : ""}autorizada`,
            );
          }
          live.reload();
        }}
      />
    </div>
  );
}

function SectionTitle() {
  return (
    <span className="inline-flex items-center gap-2">
      <FileCheck2 className="size-4 text-primary" />
      <h3 className="text-[13px] font-bold text-foreground">CT-e</h3>
    </span>
  );
}

function CteStatusCard({
  doc,
  actions,
  consulting,
  onConsult,
  onEmit,
  onCancel,
  onCorrect,
}: {
  doc: CteDocument;
  actions: ReturnType<typeof cteActions>;
  consulting: boolean;
  onConsult: () => void;
  onEmit: () => void;
  onCancel: () => void;
  onCorrect: () => void;
}) {
  const tone = CTE_STATUS_TONE[doc.status];
  const files = filesOf(doc);
  const lines: Array<[string, string]> = [];
  if (doc.number)
    lines.push(["Número", `${doc.number}${doc.series ? ` · série ${doc.series}` : ""}`]);
  if (doc.protocol) lines.push(["Protocolo", doc.protocol]);
  const authorized = formatDate(doc.authorizedAt);
  if (authorized) lines.push(["Autorizado em", authorized]);
  const cancelled = formatDate(doc.cancelledAt);
  if (cancelled) lines.push(["Cancelado em", cancelled]);
  lines.push(["Referência", doc.reference]);
  const synced = formatDate(doc.lastSyncedAt);
  if (synced) {
    lines.push([
      "Última consulta",
      `${synced}${doc.lastSyncSource ? ` · ${CTE_SYNC_SOURCE_LABEL[doc.lastSyncSource]}` : ""}`,
    ]);
  }
  const due = doc.status === "processando" ? formatDate(doc.syncDueAt) : null;
  if (due) lines.push(["Próxima consulta automática", due]);

  const showError =
    (doc.status === "rejeitado" || doc.status === "denegado" || doc.status === "pendente") &&
    (doc.lastErrorMessage || doc.errors.length > 0);
  const cancel = doc.cancel;

  return (
    <div
      data-cte-card={doc.status}
      className={cn(
        "space-y-3 rounded-2xl border bg-surface-2/45 p-3",
        tone === "danger" ? "border-destructive/30" : "border-border",
      )}
    >
      <p className="flex items-start gap-2 text-[12px] leading-relaxed text-foreground">
        <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", DOC_TONE_DOT[tone])} />
        <span data-cte-summary>{cteSummary(doc)}</span>
      </p>

      {doc.accessKey && (
        <p
          data-cte-key
          className="break-words rounded-xl bg-card/70 px-3 py-1.5 font-mono text-[11px] text-foreground"
          title={doc.accessKey}
        >
          {formatAccessKey(doc.accessKey)}
        </p>
      )}

      <dl className="grid gap-x-4 gap-y-1 text-[11.5px] sm:grid-cols-2">
        {lines.map(([label, value]) => (
          <div key={label} className="flex min-w-0 gap-1.5">
            <dt className="shrink-0 text-muted-foreground">{label}:</dt>
            <dd className="min-w-0 truncate font-semibold text-foreground" title={value}>
              {value}
            </dd>
          </div>
        ))}
      </dl>

      {showError && (
        <div
          data-cte-error={doc.lastErrorCode ?? "erro"}
          className="space-y-1 rounded-xl border border-destructive/25 bg-destructive/10 px-3 py-2 text-[11.5px] leading-relaxed text-destructive"
        >
          {doc.errors.length > 0 ? (
            <ul className="list-disc space-y-0.5 pl-4">
              {doc.errors.map((error, index) => (
                <li key={`${error.codigo}-${index}`}>
                  {error.codigo ? `${error.codigo}: ` : ""}
                  {error.mensagem}
                </li>
              ))}
            </ul>
          ) : (
            <p>
              {doc.lastErrorCode ? `${doc.lastErrorCode}: ` : ""}
              {doc.lastErrorMessage}
            </p>
          )}
          {doc.lastErrorKind === "tecnico" && (
            <p className="text-[11px]">Falha técnica: os dados do CT-e não precisam mudar.</p>
          )}
        </div>
      )}

      {cancel && cancel.situacao !== "cancelado" && doc.status === "autorizado" && (
        <p
          data-cte-cancel-state={cancel.situacao}
          className={cn(
            "rounded-xl border px-3 py-2 text-[11.5px] leading-relaxed",
            cancel.situacao === "enviando"
              ? DOC_TONE_CLASS.info
              : cancel.situacao === "recusado"
                ? DOC_TONE_CLASS.danger
                : DOC_TONE_CLASS.warning,
          )}
        >
          {cancel.situacao === "enviando"
            ? `Cancelamento pedido${cancel.porNome ? ` por ${cancel.porNome}` : ""}${cancel.em ? ` em ${formatDate(cancel.em)}` : ""}.`
            : cancel.situacao === "recusado"
              ? `Cancelamento recusado${cancel.statusSefaz ? ` (${cancel.statusSefaz})` : ""}: ${cancel.mensagem ?? "a SEFAZ não aceitou o pedido."} O CT-e continua autorizado.`
              : `${cancel.mensagem ?? "O pedido de cancelamento ficou sem resposta."}`}
        </p>
      )}
      {doc.status === "cancelado" && doc.cancelReason && (
        <p className="text-[11.5px] text-muted-foreground" data-cte-cancel-reason-view>
          Motivo do cancelamento: {doc.cancelReason}
        </p>
      )}

      {doc.filesError && (
        <p
          data-cte-files-error
          className="flex items-start gap-2 rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-[11.5px] text-foreground"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
          Os arquivos ainda não foram guardados: {doc.filesError} O FrotaK tenta de novo sozinho.
        </p>
      )}
      {doc.status === "autorizado" && !doc.xmlPath && !doc.filesError && (
        <p className="inline-flex items-center gap-2 text-[11.5px] text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" /> Guardando o XML e o DACTE...
        </p>
      )}

      {(files.length > 0 ||
        actions.consult ||
        actions.retry ||
        actions.emit ||
        actions.cancel ||
        actions.correct) && (
        <div className="flex flex-wrap items-center gap-2">
          {files.map((file) => (
            <Button
              key={file.path}
              size="sm"
              variant="outline"
              data-cte-file={file.kind}
              onClick={() => void openFile(file.path)}
            >
              <Download className="size-3.5" /> {file.label}
            </Button>
          ))}
          {actions.consult && (
            <Button
              size="sm"
              variant="outline"
              data-cte-action="consult"
              onClick={onConsult}
              disabled={consulting}
            >
              <RefreshCw className={cn("size-3.5", consulting && "animate-spin")} /> Consultar agora
            </Button>
          )}
          {(actions.retry || actions.emit) && (
            <Button size="sm" data-cte-action={actions.retry ? "retry" : "emit"} onClick={onEmit}>
              <Send className="size-3.5" />
              {actions.retry ? "Conferir e enviar de novo" : "Emitir novo CT-e"}
            </Button>
          )}
          {actions.correct && (
            <Button size="sm" variant="outline" data-cte-action="correct" onClick={onCorrect}>
              <FilePenLine className="size-3.5" /> Carta de correção
            </Button>
          )}
          {actions.cancel && (
            <Button
              size="sm"
              variant="outline"
              className="border-destructive/40 text-destructive hover:border-destructive hover:bg-destructive/10 hover:text-destructive"
              data-cte-action="cancel"
              onClick={onCancel}
            >
              <XCircle className="size-3.5" /> Cancelar CT-e
            </Button>
          )}
        </div>
      )}
      {actions.blockedReason && (
        <p className="text-[11px] text-muted-foreground" data-cte-blocked>
          {actions.blockedReason}
        </p>
      )}
    </div>
  );
}

function AttemptRow({ attempt, audit }: { attempt: CteAttempt; audit: boolean }) {
  const [open, setOpen] = useState(false);
  const outcome = OUTCOME_LABEL[attempt.outcome];
  const hasPayload = audit && (attempt.request !== null || attempt.response !== null);
  return (
    <li
      data-cte-attempt={attempt.operation}
      data-cte-attempt-outcome={attempt.outcome}
      className="space-y-1 rounded-2xl bg-surface-2/45 px-3 py-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[12px] font-bold text-foreground">
          {CTE_OPERATION_LABEL[attempt.operation] ?? attempt.operation}
        </span>
        <span className="flex items-center gap-2">
          <Badge className={cn("px-2 py-0.5 text-[9px]", DOC_TONE_CLASS[outcome.tone])}>
            {outcome.label}
          </Badge>
          <time className="text-[11px] tabular-nums text-muted-foreground">
            {formatDate(attempt.startedAt)}
          </time>
        </span>
      </div>
      <p className="text-[11px] text-muted-foreground">
        {[
          attempt.actorLabel ?? "Sistema FrotaK",
          attempt.status !== null ? `HTTP ${attempt.status}` : "sem resposta",
          attempt.latencyMs !== null ? `${attempt.latencyMs} ms` : null,
          attempt.environment === "homologacao" ? "homologação" : attempt.environment,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {attempt.errorMessage && (
        <p className="text-[11px] text-destructive">
          {attempt.errorCode ? `${attempt.errorCode}: ` : ""}
          {attempt.errorMessage}
        </p>
      )}
      {hasPayload && (
        <div>
          <Button
            variant="link"
            size="sm"
            className="h-auto px-0 text-[11px]"
            data-cte-attempt-details
            onClick={() => setOpen((value) => !value)}
          >
            {open ? "Esconder o que foi enviado e recebido" : "Ver o que foi enviado e recebido"}
          </Button>
          {open && (
            <div className="mt-1 grid gap-2 lg:grid-cols-2">
              {attempt.endpoint && (
                <p className="break-all font-mono text-[10px] text-muted-foreground lg:col-span-2">
                  {attempt.endpoint}
                </p>
              )}
              <JsonBlock label="Enviado" value={attempt.request} />
              <JsonBlock label="Recebido" value={attempt.response} />
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function JsonBlock({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="min-w-0">
      <p className="label-tiny">{label}</p>
      <pre className="max-h-64 overflow-auto rounded-xl bg-card/80 p-2 font-mono text-[10px] leading-relaxed text-foreground">
        {value === null || value === undefined ? "-" : JSON.stringify(value, null, 2)}
      </pre>
    </div>
  );
}
