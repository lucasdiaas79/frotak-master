import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  Download,
  Flag,
  Loader2,
  Map as MapIcon,
  RefreshCw,
  Send,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  consultSmartflowMdfe,
  getSmartflowMdfe,
  openSmartflowMdfeFile,
} from "@/modules/smartflow-docs/container";
import { canSmartflow, type SmartflowAccess } from "@/modules/smartflow-docs/domain/access";
import { formatAccessKey } from "@/modules/smartflow-docs/domain/documents";
import {
  MDFE_CONSULT_COOLDOWN_MS,
  MDFE_OPERATION_LABEL,
  MDFE_STATUS_LABEL,
  MDFE_SYNC_SOURCE_LABEL,
  currentMdfe,
  mdfeActions,
  mdfeSummary,
  previousMdfes,
  type MdfeAttempt,
  type MdfeCloseSituation,
  type MdfeDocument,
  type MdfeSnapshot,
  type MdfeStatus,
} from "@/modules/smartflow-docs/domain/mdfe";
import type { DocTone } from "@/modules/smartflow-docs/domain/microstatus";
import {
  MdfeCancelDialog,
  MdfeCloseDialog,
  MdfeConferenceDialog,
} from "@/modules/smartflow-docs/ui/MdfeDialogs";
import { DOC_TONE_CLASS, DOC_TONE_DOT } from "@/modules/smartflow-docs/ui/tone";
import { useSmartflowLive } from "@/modules/smartflow-docs/ui/useSmartflowLive";

const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "medium" });

function formatDate(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : dateTime.format(date);
}

function formatDay(value: string | null | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

const MDFE_STATUS_TONE: Record<MdfeStatus, DocTone> = {
  pendente: "warning",
  processando: "info",
  autorizado: "success",
  rejeitado: "danger",
  cancelado: "muted",
  encerrado: "success",
};

const CLOSE_TONE: Record<MdfeCloseSituation, DocTone> = {
  aguardando: "warning",
  agendado: "info",
  enviando: "info",
  recusado: "danger",
  erro: "warning",
  encerrado: "success",
};

const OUTCOME_LABEL: Record<MdfeAttempt["outcome"], { label: string; tone: DocTone }> = {
  sucesso: { label: "Sucesso", tone: "success" },
  pendente: { label: "Aguardando", tone: "info" },
  erro_negocio: { label: "Recusado", tone: "danger" },
  erro_tecnico: { label: "Falha técnica", tone: "warning" },
};

type FileSlot = { path: string; label: string; kind: "xml" | "pdf" | "cancelXml" | "closeXml" };

function filesOf(doc: MdfeDocument): FileSlot[] {
  const files: FileSlot[] = [];
  if (doc.xmlPath) files.push({ path: doc.xmlPath, label: "XML do MDF-e", kind: "xml" });
  if (doc.pdfPath) files.push({ path: doc.pdfPath, label: "DAMDFE (PDF)", kind: "pdf" });
  if (doc.cancelXmlPath) {
    files.push({ path: doc.cancelXmlPath, label: "XML do cancelamento", kind: "cancelXml" });
  }
  if (doc.closeXmlPath) {
    files.push({ path: doc.closeXmlPath, label: "XML do encerramento", kind: "closeXml" });
  }
  return files;
}

async function openFile(path: string) {
  const result = await openSmartflowMdfeFile(path);
  if (!result.ok) {
    toast.error("Não foi possível abrir o arquivo", { description: result.message });
    return;
  }
  window.open(result.value, "_blank", "noopener,noreferrer");
}

/**
 * MDF-e do frete (demandas 30 a 36): conferir e emitir com o CT-e, o CIOT e a composicao do frete,
 * acompanhar a SEFAZ (aviso, consulta automatica e "Consultar agora"), baixar XML e DAMDFE,
 * cancelar nas 24 horas e encerrar no fim da viagem.
 */
export function SmartflowMdfeSection({
  freightId,
  tenantId,
  access,
  onFill,
}: {
  freightId: string;
  tenantId: string;
  access: SmartflowAccess | null;
  /** "Preencher" de uma pendencia: leva ao campo no rascunho do MDF-e. */
  onFill: (field: string) => void;
}) {
  const live = useSmartflowLive<MdfeSnapshot>(freightId, tenantId, true, getSmartflowMdfe);
  const snapshot = live.data;
  const doc = currentMdfe(snapshot);
  const previous = useMemo(() => previousMdfes(snapshot), [snapshot]);
  const [now, setNow] = useState(() => Date.now());
  const [conferenceOpen, setConferenceOpen] = useState(false);
  const [cancelFor, setCancelFor] = useState<MdfeDocument | null>(null);
  const [closeFor, setCloseFor] = useState<MdfeDocument | null>(null);
  const [consulting, setConsulting] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [previousOpen, setPreviousOpen] = useState(false);

  const permissions = {
    issue: canSmartflow(access, "smartflow.documents.issue"),
    cancel: canSmartflow(access, "smartflow.documents.cancel"),
    close: canSmartflow(access, "smartflow.documents.close"),
    audit: canSmartflow(access, "smartflow.audit.read"),
  };
  const actions = mdfeActions(snapshot, permissions, { now });

  // "Consultar agora" volta sozinho depois dos 15 segundos.
  useEffect(() => {
    if (!doc?.lastSyncedAt || doc.lastSyncSource !== "operador") return;
    const wait = MDFE_CONSULT_COOLDOWN_MS - (Date.now() - Date.parse(doc.lastSyncedAt));
    if (wait <= 0) return;
    const timer = window.setTimeout(() => setNow(Date.now()), wait + 50);
    return () => window.clearTimeout(timer);
  }, [doc?.lastSyncedAt, doc?.lastSyncSource]);

  // O botao de cancelar some quando passam as 24 horas, sem recarregar a tela.
  useEffect(() => {
    if (doc?.status !== "autorizado" || !doc.cancelDeadline) return;
    const wait = Date.parse(doc.cancelDeadline) - Date.now();
    if (wait <= 0 || wait > 24 * 60 * 60 * 1000 + 60_000) return;
    const timer = window.setTimeout(() => setNow(Date.now()), wait + 50);
    return () => window.clearTimeout(timer);
  }, [doc?.status, doc?.cancelDeadline]);

  const attempts = snapshot?.attempts ?? [];

  async function consult() {
    if (!doc) return;
    setConsulting(true);
    const result = await consultSmartflowMdfe(doc.id);
    setConsulting(false);
    setNow(Date.now());
    if (!result.ok) {
      toast.error("Não foi possível consultar o MDF-e", { description: result.message });
    } else {
      toast.success(
        result.value.changed
          ? `MDF-e: ${MDFE_STATUS_LABEL[result.value.status as MdfeStatus] ?? result.value.status}`
          : "Consulta feita: nada mudou",
      );
    }
    live.reload();
  }

  if (snapshot && !snapshot.required && !doc) {
    return (
      <div data-smartflow-mdfe-section data-mdfe-status="dispensado" className="space-y-2">
        <SectionTitle />
        <p className="rounded-2xl border border-border bg-muted/40 px-3 py-2 text-[12px] text-muted-foreground">
          O MDF-e foi dispensado neste frete.
        </p>
      </div>
    );
  }

  return (
    <div
      id="smartflow-mdfe"
      data-smartflow-mdfe-section
      data-mdfe-status={doc?.status ?? (snapshot ? "nenhum" : "carregando")}
      data-mdfe-close={doc?.close?.situacao ?? undefined}
      className="space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <SectionTitle />
          {doc && (
            <Badge
              data-mdfe-badge={doc.status}
              className={cn(
                "px-2 py-0.5 text-[10px]",
                DOC_TONE_CLASS[MDFE_STATUS_TONE[doc.status]],
              )}
            >
              {MDFE_STATUS_LABEL[doc.status]}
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
          aria-label="Atualizar o MDF-e"
          disabled={live.loading}
        >
          <RefreshCw className={cn("size-3.5", live.loading && "animate-spin")} />
        </Button>
      </div>

      {live.error && !snapshot && (
        <p className="rounded-2xl border border-destructive/25 bg-destructive/10 p-3 text-[12px] text-destructive">
          Não foi possível carregar o MDF-e: {live.error}
        </p>
      )}
      {!snapshot && !live.error && (
        <p className="inline-flex items-center gap-2 text-[12px] text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" /> Carregando o MDF-e...
        </p>
      )}

      {snapshot && (!doc || doc.status === "cancelado") && (
        <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface-2/45 p-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[12px] leading-relaxed text-muted-foreground" data-mdfe-empty>
            {doc ? "O último MDF-e foi cancelado." : "Nenhum MDF-e emitido para este frete."}
            {actions.blockedReason ? ` ${actions.blockedReason}` : ""}
          </p>
          {actions.emit && (
            <Button
              size="sm"
              className="self-start sm:self-auto"
              data-mdfe-action="emit"
              onClick={() => setConferenceOpen(true)}
            >
              <Send className="size-3.5" /> {doc ? "Conferir e emitir novo" : "Conferir e emitir"}
            </Button>
          )}
        </div>
      )}

      {doc && doc.status !== "cancelado" && (
        <MdfeStatusCard
          doc={doc}
          actions={actions}
          consulting={consulting}
          onConsult={() => void consult()}
          onEmit={() => setConferenceOpen(true)}
          onCancel={() => setCancelFor(doc)}
          onClose={() => setCloseFor(doc)}
        />
      )}

      {attempts.length > 0 && (
        <div className="rounded-2xl border border-border">
          <Button
            variant="ghost"
            size="sm"
            className="h-auto w-full justify-start gap-2 px-3 py-2 text-left"
            aria-expanded={historyOpen}
            data-mdfe-attempts-toggle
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

      {(previous.length > 0 || doc?.status === "cancelado") && (
        <div className="rounded-2xl border border-border">
          <Button
            variant="ghost"
            size="sm"
            className="h-auto w-full justify-start gap-2 px-3 py-2 text-left"
            aria-expanded={previousOpen}
            data-mdfe-previous-toggle
            onClick={() => setPreviousOpen((value) => !value)}
          >
            <ChevronDown
              className={cn("size-3.5 shrink-0 transition", previousOpen ? "" : "-rotate-90")}
            />
            <span className="text-[12.5px] font-bold text-foreground">MDF-e anteriores</span>
            <span className="text-[11px] font-normal text-muted-foreground">
              {previous.length + (doc?.status === "cancelado" ? 1 : 0)}
            </span>
          </Button>
          {previousOpen && (
            <ul className="space-y-1.5 border-t border-border p-2">
              {[...(doc?.status === "cancelado" ? [doc] : []), ...previous].map((item) => (
                <li
                  key={item.id}
                  data-mdfe-previous={item.status}
                  className="space-y-1 rounded-2xl bg-surface-2/45 px-3 py-2 text-[11.5px] text-muted-foreground"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">
                      {item.number ? `Nº ${item.number}` : `Ref. ${item.reference}`}
                    </span>
                    <Badge
                      className={cn(
                        "px-2 py-0.5 text-[9px]",
                        DOC_TONE_CLASS[MDFE_STATUS_TONE[item.status]],
                      )}
                    >
                      {MDFE_STATUS_LABEL[item.status]}
                    </Badge>
                  </div>
                  {item.accessKey && (
                    <p className="break-words font-mono text-[10px]">
                      {formatAccessKey(item.accessKey)}
                    </p>
                  )}
                  {item.cancelReason && <p>Motivo: {item.cancelReason}</p>}
                  {filesOf(item).length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {filesOf(item).map((file) => (
                        <Button
                          key={file.path}
                          size="sm"
                          variant="outline"
                          data-mdfe-previous-file={file.kind}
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

      <MdfeConferenceDialog
        open={conferenceOpen}
        freightId={freightId}
        previous={doc && (doc.status === "rejeitado" || doc.status === "pendente") ? doc : null}
        onOpenChange={setConferenceOpen}
        onFill={onFill}
        onIssued={(result) => {
          if (result.warning) {
            toast.warning("MDF-e enviado sem resposta da Focus NF", {
              description: result.warning,
            });
          } else if (result.status === "rejeitado") {
            toast.error("A SEFAZ rejeitou o MDF-e", {
              description: "Veja o motivo no cartão do MDF-e, corrija e envie de novo.",
            });
          } else if (result.status === "pendente") {
            toast.error("O MDF-e não foi enviado", {
              description: "Veja o motivo no cartão do MDF-e e tente de novo.",
            });
          } else {
            toast.success("MDF-e enviado para a SEFAZ", {
              description: "A situação se atualiza sozinha.",
            });
          }
          live.reload();
        }}
      />
      <MdfeCancelDialog
        doc={cancelFor}
        onOpenChange={(open) => !open && setCancelFor(null)}
        onDone={(result) => {
          if (result.status === "cancelado") toast.success("MDF-e cancelado");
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
      <MdfeCloseDialog
        doc={closeFor}
        today={snapshot?.today ?? new Date().toISOString().slice(0, 10)}
        onOpenChange={(open) => !open && setCloseFor(null)}
        onDone={(result) => {
          if (result.status === "encerrado") {
            toast.success("MDF-e encerrado", {
              description: result.place ? `${result.place.nome}/${result.place.uf}` : undefined,
            });
          } else if (result.refused) {
            toast.error("A SEFAZ recusou o encerramento", {
              description: result.message ?? undefined,
            });
          } else {
            toast.warning("Encerramento sem resposta", {
              description: "O FrotaK tenta de novo sozinho.",
            });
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
      <MapIcon className="size-4 text-primary" />
      <h3 className="text-[13px] font-bold text-foreground">MDF-e</h3>
    </span>
  );
}

function MdfeStatusCard({
  doc,
  actions,
  consulting,
  onConsult,
  onEmit,
  onCancel,
  onClose,
}: {
  doc: MdfeDocument;
  actions: ReturnType<typeof mdfeActions>;
  consulting: boolean;
  onConsult: () => void;
  onEmit: () => void;
  onCancel: () => void;
  onClose: () => void;
}) {
  const tone = MDFE_STATUS_TONE[doc.status];
  const files = filesOf(doc);
  const close = doc.close;
  const lines: Array<[string, string]> = [];
  if (doc.number)
    lines.push(["Número", `${doc.number}${doc.series ? ` · série ${doc.series}` : ""}`]);
  if (doc.protocol) lines.push(["Protocolo", doc.protocol]);
  const authorized = formatDate(doc.authorizedAt);
  if (authorized) lines.push(["Autorizado em", authorized]);
  const deadline = doc.status === "autorizado" ? formatDate(doc.cancelDeadline) : null;
  if (deadline) lines.push(["Cancela até", deadline]);
  const closed = formatDate(doc.closedAt);
  if (closed) lines.push(["Encerrado em", closed]);
  if (doc.plate) lines.push(["Placa", `${doc.plate}${doc.ufFim ? ` · fim em ${doc.ufFim}` : ""}`]);
  lines.push(["Referência", doc.reference]);
  const synced = formatDate(doc.lastSyncedAt);
  if (synced) {
    lines.push([
      "Última consulta",
      `${synced}${doc.lastSyncSource ? ` · ${MDFE_SYNC_SOURCE_LABEL[doc.lastSyncSource]}` : ""}`,
    ]);
  }
  const due = doc.status === "processando" ? formatDate(doc.syncDueAt) : null;
  if (due) lines.push(["Próxima consulta automática", due]);

  const showError =
    (doc.status === "rejeitado" || doc.status === "pendente") &&
    (doc.lastErrorMessage || doc.errors.length > 0);
  const cancel = doc.cancel;
  const closeDetails =
    close && close.situacao !== "encerrado"
      ? [
          close.local ? `${close.local.nome}/${close.local.uf}` : null,
          formatDay(close.data),
          close.porNome ? `por ${close.porNome}` : null,
          close.tentativas
            ? `${close.tentativas} tentativa${close.tentativas > 1 ? "s" : ""}`
            : null,
          close.proximaEm ? `próxima em ${formatDate(close.proximaEm)}` : null,
        ].filter(Boolean)
      : [];

  return (
    <div
      data-mdfe-card={doc.status}
      className={cn(
        "space-y-3 rounded-2xl border bg-surface-2/45 p-3",
        tone === "danger" ? "border-destructive/30" : "border-border",
      )}
    >
      <p className="flex items-start gap-2 text-[12px] leading-relaxed text-foreground">
        <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", DOC_TONE_DOT[tone])} />
        <span data-mdfe-summary>{mdfeSummary(doc)}</span>
      </p>

      {doc.accessKey && (
        <p
          data-mdfe-key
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
          data-mdfe-error={doc.lastErrorCode ?? "erro"}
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
            <p className="text-[11px]">Falha técnica: os dados do MDF-e não precisam mudar.</p>
          )}
        </div>
      )}

      {cancel && cancel.situacao !== "cancelado" && doc.status === "autorizado" && (
        <p
          data-mdfe-cancel-state={cancel.situacao}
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
              ? `Cancelamento recusado${cancel.statusSefaz ? ` (${cancel.statusSefaz})` : ""}: ${cancel.mensagem ?? "a SEFAZ não aceitou o pedido."} O MDF-e continua autorizado.`
              : `${cancel.mensagem ?? "O pedido de cancelamento ficou sem resposta."}`}
        </p>
      )}

      {close && doc.status === "autorizado" && (
        <div
          data-mdfe-close-state={close.situacao}
          className={cn(
            "space-y-0.5 rounded-xl border px-3 py-2 text-[11.5px] leading-relaxed",
            DOC_TONE_CLASS[CLOSE_TONE[close.situacao]],
          )}
        >
          <p className="font-semibold">
            {close.situacao === "recusado"
              ? `Encerramento recusado${close.statusSefaz ? ` (${close.statusSefaz})` : ""}`
              : close.situacao === "erro"
                ? "Encerramento sem resposta"
                : close.situacao === "agendado"
                  ? "Encerramento agendado"
                  : close.situacao === "enviando"
                    ? "Encerramento enviado"
                    : "Encerramento pendente"}
          </p>
          {(close.situacao === "recusado" || close.situacao === "erro") && close.mensagem && (
            <p data-mdfe-close-message>{close.mensagem}</p>
          )}
          {closeDetails.length > 0 && <p className="text-[11px]">{closeDetails.join(" · ")}</p>}
        </div>
      )}

      {doc.status === "encerrado" && close?.local && (
        <p className="text-[11.5px] text-muted-foreground" data-mdfe-closed-place>
          Encerrado em {close.local.nome}/{close.local.uf}
          {close.data ? ` com data de ${formatDay(close.data)}` : ""}
          {close.origem === "agendada" ? " pelo FrotaK, com o frete concluído" : ""}
          {close.porNome && close.origem !== "agendada" ? ` por ${close.porNome}` : ""}.
        </p>
      )}

      {doc.filesError && (
        <p
          data-mdfe-files-error
          className="flex items-start gap-2 rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-[11.5px] text-foreground"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
          Os arquivos ainda não foram guardados: {doc.filesError} O FrotaK tenta de novo sozinho.
        </p>
      )}
      {doc.status === "autorizado" && !doc.xmlPath && !doc.filesError && (
        <p className="inline-flex items-center gap-2 text-[11.5px] text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" /> Guardando o XML e o DAMDFE...
        </p>
      )}

      {(files.length > 0 ||
        actions.consult ||
        actions.retry ||
        actions.close ||
        actions.cancel) && (
        <div className="flex flex-wrap items-center gap-2">
          {files.map((file) => (
            <Button
              key={file.path}
              size="sm"
              variant="outline"
              data-mdfe-file={file.kind}
              onClick={() => void openFile(file.path)}
            >
              <Download className="size-3.5" /> {file.label}
            </Button>
          ))}
          {actions.consult && (
            <Button
              size="sm"
              variant="outline"
              data-mdfe-action="consult"
              onClick={onConsult}
              disabled={consulting}
            >
              <RefreshCw className={cn("size-3.5", consulting && "animate-spin")} /> Consultar agora
            </Button>
          )}
          {actions.retry && (
            <Button size="sm" data-mdfe-action="retry" onClick={onEmit}>
              <Send className="size-3.5" /> Conferir e enviar de novo
            </Button>
          )}
          {actions.close && (
            <Button size="sm" data-mdfe-action="close" onClick={onClose}>
              <Flag className="size-3.5" /> Encerrar MDF-e
            </Button>
          )}
          {actions.cancel && (
            <Button
              size="sm"
              variant="outline"
              className="border-destructive/40 text-destructive hover:border-destructive hover:bg-destructive/10 hover:text-destructive"
              data-mdfe-action="cancel"
              onClick={onCancel}
            >
              <XCircle className="size-3.5" /> Cancelar MDF-e
            </Button>
          )}
        </div>
      )}
      {actions.blockedReason && (
        <p className="text-[11px] text-muted-foreground" data-mdfe-blocked>
          {actions.blockedReason}
        </p>
      )}
      {actions.cancelBlockedReason && (
        <p className="text-[11px] text-muted-foreground" data-mdfe-cancel-blocked>
          {actions.cancelBlockedReason}
        </p>
      )}
    </div>
  );
}

function AttemptRow({ attempt, audit }: { attempt: MdfeAttempt; audit: boolean }) {
  const [open, setOpen] = useState(false);
  const outcome = OUTCOME_LABEL[attempt.outcome];
  const hasPayload = audit && (attempt.request !== null || attempt.response !== null);
  return (
    <li
      data-mdfe-attempt={attempt.operation}
      data-mdfe-attempt-outcome={attempt.outcome}
      className="space-y-1 rounded-2xl bg-surface-2/45 px-3 py-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[12px] font-bold text-foreground">
          {MDFE_OPERATION_LABEL[attempt.operation] ?? attempt.operation}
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
            data-mdfe-attempt-details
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
