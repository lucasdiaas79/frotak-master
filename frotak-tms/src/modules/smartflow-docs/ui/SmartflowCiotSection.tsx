import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BellRing,
  ChevronDown,
  Download,
  FilePenLine,
  FileSignature,
  FlagTriangleRight,
  Loader2,
  RefreshCw,
  Replace,
  Send,
  ShieldCheck,
  Upload,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CIOT_RECTIFY_FIELDS } from "@/modules/smartflow-docs/application/ciot";
import {
  consultSmartflowCiot,
  getSmartflowCiot,
  openSmartflowCiotFile,
  validateSmartflowCiot,
} from "@/modules/smartflow-docs/container";
import { canSmartflow, type SmartflowAccess } from "@/modules/smartflow-docs/domain/access";
import {
  CIOT_CONSULT_COOLDOWN_MS,
  CIOT_CONTINGENCY_WINDOW_MS,
  CIOT_OPERATION_LABEL,
  CIOT_PROVIDER_LABEL,
  CIOT_STATUS_LABEL,
  CIOT_VALIDATION_HOURS,
  ciotActions,
  ciotSummary,
  currentCiot,
  formatCiotCode,
  previousCiots,
  validValidation,
  type CiotActions,
  type CiotAttempt,
  type CiotDocument,
  type CiotRectification,
  type CiotSnapshot,
  type CiotStatus,
  type CiotValidation,
} from "@/modules/smartflow-docs/domain/ciot";
import { formatTaxId } from "@/modules/smartflow-docs/domain/fiscal";
import type { DocTone } from "@/modules/smartflow-docs/domain/microstatus";
import { formatPisoMoney } from "@/modules/smartflow-docs/domain/piso";
import {
  CiotCancelDialog,
  CiotCloseDialog,
  CiotConferenceDialog,
  CiotManualDialog,
  CiotRectifyDialog,
} from "@/modules/smartflow-docs/ui/CiotDialogs";
import {
  formatAttemptError,
  formatCiotDate,
  formatCiotValue,
} from "@/modules/smartflow-docs/ui/ciotFormat";
import { DOC_TONE_CLASS, DOC_TONE_DOT } from "@/modules/smartflow-docs/ui/tone";
import { useSmartflowLive } from "@/modules/smartflow-docs/ui/useSmartflowLive";

const CIOT_STATUS_TONE: Record<CiotStatus, DocTone> = {
  pendente: "warning",
  processando: "info",
  contingencia: "warning",
  gerado: "success",
  rejeitado: "danger",
  cancelado: "muted",
  encerrado: "muted",
};

const OUTCOME_LABEL: Record<CiotAttempt["outcome"], { label: string; tone: DocTone }> = {
  sucesso: { label: "Sucesso", tone: "success" },
  pendente: { label: "Aguardando", tone: "info" },
  erro_negocio: { label: "Recusado", tone: "danger" },
  erro_tecnico: { label: "Falha técnica", tone: "warning" },
};

const VALIDATION_LABEL: Record<CiotValidation["outcome"], { label: string; tone: DocTone }> = {
  liberado: { label: "Liberado", tone: "success" },
  bloqueado: { label: "Bloqueado", tone: "danger" },
  indisponivel: { label: "ANTT indisponível", tone: "warning" },
};

const RECTIFICATION_LABEL: Record<CiotRectification["status"], { label: string; tone: DocTone }> = {
  processando: { label: "Enviando", tone: "info" },
  retificada: { label: "Retificada", tone: "success" },
  recusada: { label: "Recusada", tone: "danger" },
  erro: { label: "Sem resposta", tone: "warning" },
};

const SYNC_SOURCE_LABEL: Record<string, string> = {
  emissao: "na declaração",
  agendada: "automática",
  operador: "pedida pelo operador",
};

const OPERATION_TYPE_LABEL: Record<string, string> = {
  "1": "Lotação (padrão)",
  "2": "Fracionada (TAC agregado)",
};

async function openFile(path: string) {
  const result = await openSmartflowCiotFile(path);
  if (!result.ok) {
    toast.error("Não foi possível abrir o comprovante", { description: result.message });
    return;
  }
  window.open(result.value, "_blank", "noopener,noreferrer");
}

/** Por que o CIOT deste frete e registrado a mao (U2), ou null quando sai direto na ANTT. */
function manualReason(snapshot: CiotSnapshot): string | null {
  if (snapshot.fleetType === "terceiro") {
    return "Frete com terceiro: o CIOT é gerado pela instituição de pagamento (IPEF) e registrado aqui.";
  }
  const antt = snapshot.antt;
  if (!antt) return "A integração com a ANTT não está configurada; registre o CIOT à mão.";
  if (!antt.ready || antt.status !== "active" || !antt.environment) {
    return "A integração com a ANTT não está pronta para esta empresa; registre o CIOT à mão.";
  }
  if (!antt.eligible) {
    return "A empresa não pode gerar CIOT direto na ANTT (teste de elegibilidade); registre o CIOT à mão.";
  }
  return null;
}

/**
 * CIOT do frete (demandas 20 a 29 e U2): validar transportador e frota, conferir e declarar na
 * ANTT, acompanhar (consulta automatica e "Consultar agora"), contingencia, retificar, cancelar e
 * encerrar; ou registrar a mao o CIOT da instituicao de pagamento, com o comprovante.
 */
export function SmartflowCiotSection({
  freightId,
  tenantId,
  access,
  onFill,
}: {
  freightId: string;
  tenantId: string;
  access: SmartflowAccess | null;
  /** "Preencher" de uma pendencia: leva ao campo no rascunho do CIOT. */
  onFill: (field: string) => void;
}) {
  const live = useSmartflowLive<CiotSnapshot>(freightId, tenantId, true, getSmartflowCiot);
  const snapshot = live.data;
  const doc = currentCiot(snapshot);
  const previous = useMemo(() => previousCiots(snapshot), [snapshot]);
  const [now, setNow] = useState(() => Date.now());
  const [conference, setConference] = useState<"declare" | "contingency" | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [replacing, setReplacing] = useState<CiotDocument | null>(null);
  const [cancelFor, setCancelFor] = useState<CiotDocument | null>(null);
  const [closeFor, setCloseFor] = useState<CiotDocument | null>(null);
  const [rectifyFor, setRectifyFor] = useState<CiotDocument | null>(null);
  const [consulting, setConsulting] = useState(false);
  const [validating, setValidating] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [previousOpen, setPreviousOpen] = useState(false);

  const permissions = {
    issue: canSmartflow(access, "smartflow.documents.issue"),
    cancel: canSmartflow(access, "smartflow.documents.cancel"),
    correct: canSmartflow(access, "smartflow.documents.correct"),
    close: canSmartflow(access, "smartflow.documents.close"),
    audit: canSmartflow(access, "smartflow.audit.read"),
  };
  const manual = snapshot ? manualReason(snapshot) : null;
  const direct = !!snapshot && manual === null;
  const ipef = snapshot?.fleetType === "terceiro";
  const actions = ciotActions(snapshot, permissions, { direct, now });
  const environment = snapshot?.antt?.environment ?? null;
  const latestValidation =
    snapshot?.validations.find((item) => !environment || item.environment === environment) ?? null;
  // Na tela so da para conferir prazo e ambiente; as placas a conferencia confere ao declarar.
  const validationOpen = !!validValidation(snapshot, {
    environment,
    plates: latestValidation?.plates ?? [],
    now,
  });

  // "Consultar agora" volta sozinho depois dos 15 segundos; a contingencia some depois dos 30 min.
  useEffect(() => {
    const waits: number[] = [];
    if (doc?.lastSyncedAt && doc.lastSyncSource === "operador") {
      waits.push(CIOT_CONSULT_COOLDOWN_MS - (Date.now() - Date.parse(doc.lastSyncedAt)));
    }
    if (snapshot?.contingencySince) {
      waits.push(CIOT_CONTINGENCY_WINDOW_MS - (Date.now() - Date.parse(snapshot.contingencySince)));
    }
    const wait = Math.min(...waits.filter((value) => value > 0));
    if (!Number.isFinite(wait)) return;
    const timer = window.setTimeout(() => setNow(Date.now()), wait + 50);
    return () => window.clearTimeout(timer);
  }, [doc?.lastSyncedAt, doc?.lastSyncSource, snapshot?.contingencySince]);

  const rectifications = useMemo(
    () => (snapshot?.rectifications ?? []).filter((item) => item.documentId === doc?.id),
    [snapshot, doc?.id],
  );
  const attempts = snapshot?.attempts ?? [];

  async function consult() {
    if (!doc) return;
    setConsulting(true);
    const result = await consultSmartflowCiot(doc.id);
    setConsulting(false);
    setNow(Date.now());
    if (!result.ok) {
      toast.error("Não foi possível consultar o CIOT", { description: result.message });
    } else {
      toast.success(
        result.value.changed
          ? `CIOT: ${CIOT_STATUS_LABEL[result.value.status as CiotStatus] ?? result.value.status}`
          : "Consulta feita: nada mudou",
      );
    }
    live.reload();
  }

  async function validate() {
    setValidating(true);
    const result = await validateSmartflowCiot(freightId);
    setValidating(false);
    if (!result.ok) {
      toast.error("Não foi possível validar na ANTT", { description: result.message });
    } else if (result.value.outcome === "liberado") {
      toast.success("Transportador e frota liberados na ANTT", {
        description: result.value.message ?? undefined,
      });
    } else if (result.value.outcome === "bloqueado") {
      toast.error("A ANTT não liberou o transportador ou a frota", {
        description: result.value.reasons.join(" ") || result.value.message || undefined,
      });
    } else {
      toast.warning("A ANTT não respondeu", { description: result.value.message ?? undefined });
    }
    live.reload();
  }

  function declared(result: { status: string; warning: string | null }) {
    if (result.status === "gerado") {
      toast.success("CIOT gerado na ANTT", { description: "O código já está no cartão do CIOT." });
    } else if (result.status === "contingencia") {
      toast.warning("CIOT declarado em contingência", {
        description: "O FrotaK transmite para a ANTT assim que ela voltar.",
      });
    } else if (result.warning) {
      toast.warning("CIOT enviado sem resposta da ANTT", { description: result.warning });
    } else if (result.status === "rejeitado") {
      toast.error("A ANTT recusou a declaração", {
        description: "Veja o motivo no cartão do CIOT, corrija e declare de novo.",
      });
    } else {
      toast.error("O CIOT não foi gerado", {
        description: "Veja o motivo no cartão do CIOT e tente de novo.",
      });
    }
    live.reload();
  }

  if (snapshot && !snapshot.required && !doc) {
    return (
      <div data-smartflow-ciot-section data-ciot-status="dispensado" className="space-y-2">
        <SectionTitle />
        <p className="rounded-2xl border border-border bg-muted/40 px-3 py-2 text-[12px] text-muted-foreground">
          O CIOT não é exigido neste frete.
        </p>
      </div>
    );
  }

  const openForNew = !doc || doc.status === "cancelado";

  return (
    <div
      id="smartflow-ciot"
      data-smartflow-ciot-section
      data-ciot-status={doc?.status ?? (snapshot ? "nenhum" : "carregando")}
      data-ciot-route={snapshot ? (direct ? "direct" : "manual") : undefined}
      className="space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <SectionTitle />
          {doc && (
            <Badge
              data-ciot-badge={doc.status}
              className={cn(
                "px-2 py-0.5 text-[10px]",
                DOC_TONE_CLASS[CIOT_STATUS_TONE[doc.status]],
              )}
            >
              {CIOT_STATUS_LABEL[doc.status]}
            </Badge>
          )}
          {doc && doc.provider !== "antt" && (
            <Badge className={cn("px-2 py-0.5 text-[10px]", DOC_TONE_CLASS.muted)}>
              {CIOT_PROVIDER_LABEL[doc.provider]}
            </Badge>
          )}
          {(doc?.environment ?? (direct ? environment : null)) === "homologacao" && (
            <Badge className={cn("px-2 py-0.5 text-[10px]", DOC_TONE_CLASS.info)}>
              Homologação
            </Badge>
          )}
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={live.reload}
          aria-label="Atualizar o CIOT"
          disabled={live.loading}
        >
          <RefreshCw className={cn("size-3.5", live.loading && "animate-spin")} />
        </Button>
      </div>

      {live.error && !snapshot && (
        <p className="rounded-2xl border border-destructive/25 bg-destructive/10 p-3 text-[12px] text-destructive">
          Não foi possível carregar o CIOT: {live.error}
        </p>
      )}
      {!snapshot && !live.error && (
        <p className="inline-flex items-center gap-2 text-[12px] text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" /> Carregando o CIOT...
        </p>
      )}

      {snapshot && manual && openForNew && (
        <p
          data-ciot-manual-route={ipef ? "ipef" : "upload"}
          className="rounded-2xl border border-border bg-muted/40 px-3 py-2 text-[12px] leading-relaxed text-muted-foreground"
        >
          {manual}
        </p>
      )}

      {snapshot &&
        direct &&
        latestValidation &&
        (openForNew || doc?.status === "pendente" || doc?.status === "rejeitado") && (
          <ValidationCard validation={latestValidation} valid={validationOpen} />
        )}

      {actions.contingency && (
        <div
          data-ciot-contingency-offer
          className="flex flex-col gap-3 rounded-2xl border border-warning/35 bg-warning/10 p-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="flex items-start gap-2 text-[12px] leading-relaxed text-foreground">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
            <span>
              A ANTT falhou
              {snapshot?.contingencySince ? ` às ${formatCiotDate(snapshot.contingencySince)}` : ""}
              . Se a viagem não pode esperar, declare em contingência; o FrotaK transmite quando a
              ANTT voltar.
            </span>
          </p>
          <Button
            size="sm"
            variant="outline"
            className="self-start sm:self-auto"
            data-ciot-action="contingency"
            onClick={() => setConference("contingency")}
          >
            <FlagTriangleRight className="size-3.5" /> Declarar em contingência
          </Button>
        </div>
      )}

      {snapshot && !doc && (
        <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface-2/45 p-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[12px] leading-relaxed text-muted-foreground">
            {direct
              ? "Nenhum CIOT declarado para este frete. Valide o transportador e a frota e confira antes de declarar."
              : "Nenhum CIOT registrado para este frete."}
            {actions.blockedReason ? ` ${actions.blockedReason}` : ""}
          </p>
          <NewCiotButtons
            actions={actions}
            direct={direct}
            validating={validating}
            onValidate={() => void validate()}
            onDeclare={() => setConference("declare")}
            onManual={() => {
              setReplacing(null);
              setManualOpen(true);
            }}
          />
        </div>
      )}

      {doc && (
        <CiotStatusCard
          doc={doc}
          actions={actions}
          direct={direct}
          consulting={consulting}
          validating={validating}
          onConsult={() => void consult()}
          onValidate={() => void validate()}
          onDeclare={() => setConference("declare")}
          onManual={() => {
            setReplacing(null);
            setManualOpen(true);
          }}
          onReplace={() => {
            setReplacing(doc);
            setManualOpen(true);
          }}
          onCancel={() => setCancelFor(doc)}
          onClose={() => setCloseFor(doc)}
          onRectify={() => setRectifyFor(doc)}
        />
      )}

      {rectifications.length > 0 && (
        <div className="space-y-1.5" data-ciot-rectifications>
          <p className="label-tiny">Retificações</p>
          <ul className="space-y-1.5">
            {rectifications.map((item) => (
              <RectificationRow key={item.id} item={item} />
            ))}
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
            data-ciot-attempts-toggle
            onClick={() => setHistoryOpen((value) => !value)}
          >
            <ChevronDown
              className={cn("size-3.5 shrink-0 transition", historyOpen ? "" : "-rotate-90")}
            />
            <span className="text-[12.5px] font-bold text-foreground">Chamadas à ANTT</span>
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
            data-ciot-previous-toggle
            onClick={() => setPreviousOpen((value) => !value)}
          >
            <ChevronDown
              className={cn("size-3.5 shrink-0 transition", previousOpen ? "" : "-rotate-90")}
            />
            <span className="text-[12.5px] font-bold text-foreground">CIOT anteriores</span>
            <span className="text-[11px] font-normal text-muted-foreground">{previous.length}</span>
          </Button>
          {previousOpen && (
            <ul className="space-y-1.5 border-t border-border p-2">
              {previous.map((item) => (
                <li
                  key={item.id}
                  data-ciot-previous={item.status}
                  className="space-y-1 rounded-2xl bg-surface-2/45 px-3 py-2 text-[11.5px] text-muted-foreground"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-foreground">
                      {item.code
                        ? formatCiotCode(item.code, item.verifier)
                        : `Ref. ${item.reference}`}
                    </span>
                    <Badge
                      className={cn(
                        "px-2 py-0.5 text-[9px]",
                        DOC_TONE_CLASS[CIOT_STATUS_TONE[item.status]],
                      )}
                    >
                      {CIOT_STATUS_LABEL[item.status]}
                    </Badge>
                  </div>
                  <p>{CIOT_PROVIDER_LABEL[item.provider]}</p>
                  {item.cancelReason && <p>Motivo: {item.cancelReason}</p>}
                  {item.status === "rejeitado" && item.lastErrorMessage && (
                    <p>{item.lastErrorMessage}</p>
                  )}
                  {item.filePath && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void openFile(item.filePath!)}
                    >
                      <Download className="size-3.5" /> Comprovante
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <CiotConferenceDialog
        open={conference !== null}
        mode={conference ?? "declare"}
        freightId={freightId}
        previous={doc && (doc.status === "rejeitado" || doc.status === "pendente") ? doc : null}
        snapshot={snapshot}
        onOpenChange={(open) => !open && setConference(null)}
        onFill={onFill}
        onDone={declared}
      />
      <CiotManualDialog
        open={manualOpen}
        tenantId={tenantId}
        freightId={freightId}
        ipef={ipef}
        replacing={replacing}
        onOpenChange={(open) => {
          setManualOpen(open);
          if (!open) setReplacing(null);
        }}
        onDone={() => {
          toast.success(replacing ? "CIOT trocado" : "CIOT registrado");
          live.reload();
        }}
      />
      <CiotCancelDialog
        doc={cancelFor}
        onOpenChange={(open) => !open && setCancelFor(null)}
        onDone={(result) => {
          if (result.status === "cancelado") toast.success("CIOT cancelado");
          else if (result.refused) {
            toast.error("A ANTT recusou o cancelamento", {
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
      <CiotCloseDialog
        doc={closeFor}
        onOpenChange={(open) => !open && setCloseFor(null)}
        onDone={(result) => {
          if (result.status === "encerrado") toast.success("CIOT encerrado");
          else if (result.refused) {
            toast.error("A ANTT recusou o encerramento", {
              description: result.message ?? undefined,
            });
          } else {
            toast.warning("Encerramento sem resposta", {
              description: result.message ?? undefined,
            });
          }
          live.reload();
        }}
      />
      <CiotRectifyDialog
        doc={rectifyFor}
        onOpenChange={(open) => !open && setRectifyFor(null)}
        onDone={(result) => {
          if (result.status === "retificada") toast.success("CIOT retificado na ANTT");
          live.reload();
        }}
      />
    </div>
  );
}

function SectionTitle() {
  return (
    <span className="inline-flex items-center gap-2">
      <FileSignature className="size-4 text-primary" />
      <h3 className="text-[13px] font-bold text-foreground">CIOT</h3>
    </span>
  );
}

function NewCiotButtons({
  actions,
  direct,
  validating,
  onValidate,
  onDeclare,
  onManual,
}: {
  actions: CiotActions;
  direct: boolean;
  validating: boolean;
  onValidate: () => void;
  onDeclare: () => void;
  onManual: () => void;
}) {
  if (!actions.validate && !actions.declare && !actions.registerManual) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
      {direct && actions.validate && (
        <Button
          size="sm"
          variant="outline"
          data-ciot-action="validate"
          onClick={onValidate}
          disabled={validating}
        >
          {validating ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <ShieldCheck className="size-3.5" />
          )}
          Validar na ANTT
        </Button>
      )}
      {direct && actions.declare && (
        <Button size="sm" data-ciot-action="declare" onClick={onDeclare}>
          <Send className="size-3.5" /> Conferir e declarar
        </Button>
      )}
      {actions.registerManual && (
        <Button
          size="sm"
          variant={direct ? "ghost" : "default"}
          data-ciot-action="manual"
          onClick={onManual}
        >
          <Upload className="size-3.5" /> {direct ? "Registrar CIOT feito fora" : "Registrar CIOT"}
        </Button>
      )}
    </div>
  );
}

function ValidationCard({ validation, valid }: { validation: CiotValidation; valid: boolean }) {
  const outcome = VALIDATION_LABEL[validation.outcome];
  const checked = formatCiotDate(validation.checkedAt);
  const until =
    validation.outcome === "liberado"
      ? formatCiotDate(
          new Date(
            Date.parse(validation.checkedAt) + CIOT_VALIDATION_HOURS * 60 * 60 * 1000,
          ).toISOString(),
        )
      : null;
  // O resumo ja traz o motivo quando ha um so: a lista mostra so o que ele nao disse.
  const extraReasons = validation.reasons.filter(
    (reason) => !(validation.message ?? "").includes(reason),
  );
  return (
    <div
      data-ciot-validation={validation.outcome}
      data-ciot-validation-valid={valid ? "sim" : "nao"}
      className={cn(
        "space-y-1.5 rounded-2xl border bg-surface-2/45 p-3",
        validation.outcome === "bloqueado" ? "border-destructive/30" : "border-border",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-[12px] font-bold text-foreground">
          <ShieldCheck className="size-3.5 text-primary" /> Validação na ANTT
        </span>
        <Badge className={cn("px-2 py-0.5 text-[9px]", DOC_TONE_CLASS[outcome.tone])}>
          {outcome.label}
        </Badge>
      </div>
      {validation.message && (
        <p
          className={cn(
            "text-[11.5px] leading-relaxed",
            validation.outcome === "bloqueado" ? "text-destructive" : "text-foreground",
          )}
        >
          {validation.message}
        </p>
      )}
      {extraReasons.length > 0 && validation.outcome === "bloqueado" && (
        <ul className="list-disc space-y-0.5 pl-4 text-[11.5px] text-destructive">
          {extraReasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
      <p className="text-[10.5px] text-muted-foreground">
        {[
          validation.plates.length ? `Placas: ${validation.plates.join(", ")}` : null,
          checked ? `em ${checked}` : null,
          validation.checkedBy,
          until && valid ? `vale até ${until}` : null,
          validation.outcome === "liberado" && !valid ? "vencida ou com outras placas" : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
    </div>
  );
}

function CiotStatusCard({
  doc,
  actions,
  direct,
  consulting,
  validating,
  onConsult,
  onValidate,
  onDeclare,
  onManual,
  onReplace,
  onCancel,
  onClose,
  onRectify,
}: {
  doc: CiotDocument;
  actions: CiotActions;
  direct: boolean;
  consulting: boolean;
  validating: boolean;
  onConsult: () => void;
  onValidate: () => void;
  onDeclare: () => void;
  onManual: () => void;
  onReplace: () => void;
  onCancel: () => void;
  onClose: () => void;
  onRectify: () => void;
}) {
  const tone = CIOT_STATUS_TONE[doc.status];
  const antt = doc.provider === "antt";
  // Em contingencia o codigo e o identificador da operacao, sem verificador, ate a ANTT receber.
  const provisional = doc.status === "contingencia" && !doc.verifier;
  const lines: Array<[string, string]> = [];
  if (doc.protocol) lines.push(["Protocolo", doc.protocol]);
  if (doc.operationId && !(provisional && doc.code === doc.operationId)) {
    lines.push(["Identificador da operação", doc.operationId]);
  }
  if (doc.operationType) {
    lines.push(["Tipo", OPERATION_TYPE_LABEL[doc.operationType] ?? doc.operationType]);
  }
  const tripStart = formatCiotDate(doc.tripStart);
  if (tripStart) lines.push(["Início da viagem", tripStart]);
  const tripEnd = formatCiotDate(doc.tripEnd);
  if (tripEnd) lines.push(["Fim da viagem", tripEnd]);
  const generated = formatCiotDate(doc.generatedAt);
  if (generated) lines.push([antt ? "Gerado em" : "Registrado em", generated]);
  const deadline = antt && doc.status === "gerado" ? formatCiotDate(doc.cancelDeadline) : null;
  if (deadline) lines.push(["Cancela até", deadline]);
  const closed = formatCiotDate(doc.closedAt);
  if (closed) lines.push(["Encerrado em", closed]);
  const cancelled = formatCiotDate(doc.cancelledAt);
  if (cancelled) lines.push(["Cancelado em", cancelled]);
  if (doc.manual?.instituicao) lines.push(["Instituição", doc.manual.instituicao]);
  if (doc.manual?.responsavel) lines.push(["Responsável", formatTaxId(doc.manual.responsavel)]);
  if (doc.manual?.porNome) lines.push(["Registrado por", doc.manual.porNome]);
  lines.push(["Referência", doc.reference]);
  const synced = formatCiotDate(doc.lastSyncedAt);
  if (synced) {
    lines.push([
      "Última consulta",
      `${synced}${doc.lastSyncSource ? ` · ${SYNC_SOURCE_LABEL[doc.lastSyncSource]}` : ""}`,
    ]);
  }
  const due =
    doc.status === "processando" || doc.status === "contingencia"
      ? formatCiotDate(doc.syncDueAt)
      : null;
  if (due) {
    lines.push([
      doc.status === "contingencia" ? "Próxima transmissão" : "Próxima consulta automática",
      due,
    ]);
  }

  const showError =
    (doc.status === "rejeitado" || doc.status === "pendente" || doc.status === "processando") &&
    (doc.lastErrorMessage || doc.errors.length > 0);
  const cancel = doc.cancel;
  const closing = doc.closing;
  const piso = doc.piso;
  const hasButtons =
    !!doc.filePath ||
    actions.consult ||
    actions.declare ||
    actions.validate ||
    actions.registerManual ||
    actions.cancel ||
    actions.close ||
    actions.rectify ||
    actions.replaceManual ||
    actions.cancelManual ||
    actions.closeManual;
  const retry = doc.status === "pendente" || doc.status === "rejeitado";

  return (
    <div
      data-ciot-card={doc.status}
      data-ciot-provider={doc.provider}
      className={cn(
        "space-y-3 rounded-2xl border bg-surface-2/45 p-3",
        tone === "danger" ? "border-destructive/30" : "border-border",
      )}
    >
      <p className="flex items-start gap-2 text-[12px] leading-relaxed text-foreground">
        <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", DOC_TONE_DOT[tone])} />
        <span data-ciot-summary>{ciotSummary(doc)}</span>
      </p>

      {doc.code && (
        <div className="rounded-xl bg-card/70 px-3 py-2">
          <p className="label-tiny">
            {provisional
              ? "Identificador da operação · vale como CIOT até a ANTT receber"
              : "CIOT e código verificador"}
          </p>
          <p
            data-ciot-code
            data-ciot-code-provisional={provisional ? "true" : undefined}
            className="break-words font-mono text-[15px] font-bold tracking-wide text-foreground"
          >
            {provisional ? doc.code : formatCiotCode(doc.code, doc.verifier)}
          </p>
        </div>
      )}

      {doc.notice && (
        <div
          data-ciot-notice
          role="note"
          className="space-y-1 rounded-xl border border-warning/40 bg-warning/15 px-3 py-2 text-[12px] leading-relaxed text-foreground"
        >
          <p className="flex items-center gap-2 font-bold">
            <BellRing className="size-4 text-warning" /> Aviso da ANTT ao transportador
          </p>
          <p className="whitespace-pre-line">{doc.notice}</p>
          <p className="text-[11px] text-muted-foreground">
            Repasse este aviso ao transportador; ele também fica no histórico do frete.
          </p>
        </div>
      )}
      {doc.noticeLost && !doc.notice && (
        <p
          data-ciot-notice-lost
          className="rounded-xl border border-border bg-muted/40 px-3 py-2 text-[11.5px] text-muted-foreground"
        >
          O CIOT foi recuperado pela consulta. A ANTT não devolve o aviso ao transportador na
          consulta; confira no portal da ANTT se houver.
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

      {piso && (
        <p data-ciot-piso-record={piso.situacao} className="text-[11px] text-muted-foreground">
          Piso mínimo:{" "}
          {piso.situacao === "conforme"
            ? `conforme${piso.piso !== null ? ` (piso ${formatPisoMoney(piso.piso)})` : ""}`
            : piso.situacao === "nao_aplica"
              ? "não se aplica (carga fracionada)"
              : piso.situacao === "abaixo"
                ? "abaixo do piso"
                : "sem cálculo (confirmado pelo operador)"}
          {piso.tabela ? ` · tabela ${piso.tabela}` : ""}
          {piso.versao ? ` · ${piso.versao}` : ""}
          {piso.versaoTeste ? " · tabela de teste" : ""}
          {piso.confirmadoPor ? ` · confirmado por ${piso.confirmadoPor}` : ""}
        </p>
      )}

      {showError && (
        <div
          data-ciot-error={doc.lastErrorCode ?? "erro"}
          className={cn(
            "space-y-1 rounded-xl border px-3 py-2 text-[11.5px] leading-relaxed",
            doc.lastErrorKind === "tecnico"
              ? DOC_TONE_CLASS.warning
              : "border-destructive/25 bg-destructive/10 text-destructive",
          )}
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
            <p className="text-[11px]">Falha técnica: os dados do CIOT não precisam mudar.</p>
          )}
        </div>
      )}

      {doc.contingency && doc.status !== "gerado" && doc.status !== "encerrado" && (
        <p
          data-ciot-contingency={doc.contingency.situacao}
          className={cn(
            "rounded-xl border px-3 py-2 text-[11.5px] leading-relaxed",
            doc.contingency.situacao === "prazo_vencido" || doc.contingency.situacao === "recusada"
              ? DOC_TONE_CLASS.danger
              : DOC_TONE_CLASS.warning,
          )}
        >
          Contingência{doc.contingency.porNome ? ` declarada por ${doc.contingency.porNome}` : ""}
          {doc.contingency.registradaEm
            ? ` em ${formatCiotDate(doc.contingency.registradaEm)}`
            : ""}
          {doc.contingency.justificativa
            ? `. Justificativa: ${doc.contingency.justificativa}`
            : "."}
        </p>
      )}

      {closing && doc.status === "gerado" && (
        <p
          data-ciot-closing={closing.situacao}
          data-ciot-closing-stopped={closing.parado ? "sim" : undefined}
          className={cn(
            "rounded-xl border px-3 py-2 text-[11.5px] leading-relaxed",
            closing.situacao === "recusado" || closing.parado
              ? DOC_TONE_CLASS.danger
              : closing.situacao === "erro" || closing.situacao === "aguardando"
                ? DOC_TONE_CLASS.warning
                : DOC_TONE_CLASS.info,
          )}
        >
          {closing.situacao === "agendado"
            ? `Encerramento na ANTT agendado${closing.previstoPara ? ` para ${formatCiotDate(closing.previstoPara)}` : ""}.${closing.motivo ? ` ${closing.motivo}` : ""}`
            : closing.situacao === "enviando"
              ? "Encerramento enviado; aguardando a ANTT."
              : closing.situacao === "recusado"
                ? `A ANTT recusou o encerramento: ${closing.mensagem ?? "sem motivo informado"}. O CIOT continua gerado.`
                : closing.parado
                  ? `O encerramento automático parou depois de ${closing.tentativas ?? 0} tentativas${closing.mensagem ? ` (${closing.mensagem})` : ""}. Use "Encerrar agora".`
                  : closing.situacao === "erro"
                    ? `O encerramento não chegou à ANTT: ${closing.mensagem ?? "ficou sem resposta."} O FrotaK tenta de novo sozinho${closing.tentativas ? ` (${closing.tentativas} de 12)` : ""}.`
                    : (closing.motivo ??
                      closing.mensagem ??
                      "Aguardando o fim da viagem para encerrar.")}
        </p>
      )}

      {cancel && cancel.situacao !== "cancelado" && doc.status === "gerado" && (
        <p
          data-ciot-cancel-state={cancel.situacao}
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
            ? `Cancelamento pedido${cancel.porNome ? ` por ${cancel.porNome}` : ""}.`
            : cancel.situacao === "recusado"
              ? `Cancelamento recusado: ${cancel.mensagem ?? "a ANTT não aceitou o pedido."} O CIOT continua gerado.`
              : `${cancel.mensagem ?? "O pedido de cancelamento ficou sem resposta."}`}
        </p>
      )}
      {doc.status === "cancelado" && doc.cancelReason && (
        <p className="text-[11.5px] text-muted-foreground" data-ciot-cancel-reason-view>
          Motivo do cancelamento: {doc.cancelReason}
        </p>
      )}
      {doc.manual?.observacao && (
        <p className="text-[11.5px] text-muted-foreground">Observação: {doc.manual.observacao}</p>
      )}

      {hasButtons && (
        <div className="flex flex-wrap items-center gap-2">
          {doc.filePath && (
            <Button
              size="sm"
              variant="outline"
              data-ciot-file="comprovante"
              onClick={() => void openFile(doc.filePath!)}
            >
              <Download className="size-3.5" /> Comprovante
            </Button>
          )}
          {actions.consult && (
            <Button
              size="sm"
              variant="outline"
              data-ciot-action="consult"
              onClick={onConsult}
              disabled={consulting}
            >
              <RefreshCw className={cn("size-3.5", consulting && "animate-spin")} /> Consultar agora
            </Button>
          )}
          {direct && actions.validate && (retry || doc.status === "cancelado") && (
            <Button
              size="sm"
              variant="outline"
              data-ciot-action="validate"
              onClick={onValidate}
              disabled={validating}
            >
              {validating ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="size-3.5" />
              )}
              Validar na ANTT
            </Button>
          )}
          {direct && actions.declare && (
            <Button size="sm" data-ciot-action={retry ? "retry" : "declare"} onClick={onDeclare}>
              <Send className="size-3.5" />
              {retry ? "Conferir e declarar de novo" : "Declarar novo CIOT"}
            </Button>
          )}
          {actions.registerManual && (retry || doc.status === "cancelado") && (
            <Button
              size="sm"
              variant={direct ? "ghost" : "default"}
              data-ciot-action="manual"
              onClick={onManual}
            >
              <Upload className="size-3.5" />{" "}
              {direct ? "Registrar CIOT feito fora" : "Registrar CIOT"}
            </Button>
          )}
          {actions.rectify && (
            <Button size="sm" variant="outline" data-ciot-action="rectify" onClick={onRectify}>
              <FilePenLine className="size-3.5" /> Retificar
            </Button>
          )}
          {(actions.close || actions.closeManual) && (
            <Button size="sm" variant="outline" data-ciot-action="close" onClick={onClose}>
              <FlagTriangleRight className="size-3.5" />
              {actions.close ? "Encerrar agora" : "Marcar como encerrado"}
            </Button>
          )}
          {actions.replaceManual && (
            <Button size="sm" variant="outline" data-ciot-action="replace" onClick={onReplace}>
              <Replace className="size-3.5" /> Trocar CIOT
            </Button>
          )}
          {(actions.cancel || actions.cancelManual) && (
            <Button
              size="sm"
              variant="outline"
              className="border-destructive/40 text-destructive hover:border-destructive hover:bg-destructive/10 hover:text-destructive"
              data-ciot-action="cancel"
              onClick={onCancel}
            >
              <XCircle className="size-3.5" />{" "}
              {actions.cancel ? "Cancelar CIOT" : "Cancelar registro"}
            </Button>
          )}
        </div>
      )}
      {antt && doc.status === "gerado" && !actions.cancel && deadline === null && (
        <p className="text-[11px] text-muted-foreground" data-ciot-cancel-closed>
          O prazo de cancelamento na ANTT passou.
        </p>
      )}
      {actions.blockedReason && (
        <p className="text-[11px] text-muted-foreground" data-ciot-blocked>
          {actions.blockedReason}
        </p>
      )}
    </div>
  );
}

function RectificationRow({ item }: { item: CiotRectification }) {
  const status = RECTIFICATION_LABEL[item.status];
  const changes = CIOT_RECTIFY_FIELDS.filter(
    ({ key }) => item.after[key] !== undefined && item.after[key] !== item.before[key],
  );
  return (
    <li
      data-ciot-rectification={item.status}
      className="space-y-1 rounded-2xl border border-border bg-surface-2/45 px-3 py-2 text-[12px] leading-relaxed"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-foreground">{item.reason}</span>
        <Badge className={cn("px-2 py-0.5 text-[9px]", DOC_TONE_CLASS[status.tone])}>
          {status.label}
        </Badge>
      </div>
      {changes.length > 0 && (
        <ul className="space-y-0.5 text-[11.5px] text-muted-foreground">
          {changes.map(({ key, label }) => (
            <li key={key}>
              {label}: {formatCiotValue(key, item.before[key])} →{" "}
              <strong className="text-foreground">{formatCiotValue(key, item.after[key])}</strong>
            </li>
          ))}
        </ul>
      )}
      <p className="text-[10.5px] text-muted-foreground">
        {[item.requestedBy, formatCiotDate(item.requestedAt)].filter(Boolean).join(" · ")}
        {item.status !== "retificada" && item.message ? ` · ${item.message}` : ""}
      </p>
    </li>
  );
}

function AttemptRow({ attempt, audit }: { attempt: CiotAttempt; audit: boolean }) {
  const [open, setOpen] = useState(false);
  const outcome = OUTCOME_LABEL[attempt.outcome];
  const hasPayload = audit && (attempt.request !== null || attempt.response !== null);
  return (
    <li
      data-ciot-attempt={attempt.operation}
      data-ciot-attempt-outcome={attempt.outcome}
      className="space-y-1 rounded-2xl bg-surface-2/45 px-3 py-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[12px] font-bold text-foreground">
          {CIOT_OPERATION_LABEL[attempt.operation] ?? attempt.operation}
        </span>
        <span className="flex items-center gap-2">
          <Badge className={cn("px-2 py-0.5 text-[9px]", DOC_TONE_CLASS[outcome.tone])}>
            {outcome.label}
          </Badge>
          <time className="text-[11px] tabular-nums text-muted-foreground">
            {formatCiotDate(attempt.startedAt)}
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
          {formatAttemptError(attempt.errorCode, attempt.errorMessage)}
        </p>
      )}
      {hasPayload && (
        <div>
          <Button
            variant="link"
            size="sm"
            className="h-auto px-0 text-[11px]"
            data-ciot-attempt-details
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
