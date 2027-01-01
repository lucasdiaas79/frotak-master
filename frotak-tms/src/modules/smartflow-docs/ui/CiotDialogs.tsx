import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Info, Loader2, Paperclip, Scale, ShieldCheck } from "lucide-react";
import { Modal } from "@/components/Modal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  CIOT_NOTE_MAX,
  CIOT_REASON_MAX,
  CIOT_REASON_MIN,
  CIOT_RECTIFY_FIELDS,
  CIOT_RECTIFY_REASON_MAX,
  CIOT_RECTIFY_REASON_MIN,
  ciotCancelReasonProblem,
  normalizeCiotText,
  rectifyValueProblem,
  registerCiotProblems,
  type CiotRectifyField,
} from "@/modules/smartflow-docs/application/ciot";
import {
  cancelManualSmartflowCiot,
  cancelSmartflowCiot,
  closeManualSmartflowCiot,
  closeSmartflowCiot,
  declareSmartflowCiot,
  declareSmartflowCiotContingency,
  getSmartflowCiotConference,
  rectifySmartflowCiot,
  registerSmartflowCiot,
} from "@/modules/smartflow-docs/container";
import {
  CIOT_VALIDATION_HOURS,
  formatCiotCode,
  validValidation,
  type CiotDocument,
  type CiotSnapshot,
  type CiotValidation,
} from "@/modules/smartflow-docs/domain/ciot";
import type { CiotConference } from "@/modules/smartflow-docs/domain/ciotMapping";
import {
  CTE_ORIGIN_LABEL,
  CTE_SECTION_LABEL,
  type CteConferenceField,
  type CteFieldOrigin,
  type CteSection,
} from "@/modules/smartflow-docs/domain/cteMapping";
import { CARGO_TYPE_ANTT, draftGroupLabel } from "@/modules/smartflow-docs/domain/draftCatalog";
import { smartflowErrorMessage } from "@/modules/smartflow-docs/domain/errors";
import type { DocTone } from "@/modules/smartflow-docs/domain/microstatus";
import { formatPisoMoney } from "@/modules/smartflow-docs/domain/piso";
import { formatCiotDate, formatCiotValue } from "@/modules/smartflow-docs/ui/ciotFormat";
import { DOC_TONE_CLASS } from "@/modules/smartflow-docs/ui/tone";

const ORIGIN_TONE: Record<CteFieldOrigin, DocTone> = {
  auto: "muted",
  manual: "info",
  override: "warning",
  fixo: "muted",
  derivado: "muted",
};

const SECTIONS: CteSection[] = ["operacao", "fiscal"];

const RELOAD_MESSAGES = [
  smartflowErrorMessage("SMARTFLOW_CIOT_CHANGED"),
  smartflowErrorMessage("SMARTFLOW_CIOT_NOT_READY"),
];

function ciotName(doc: CiotDocument | null) {
  return doc?.code ? `CIOT ${formatCiotCode(doc.code, doc.verifier)}` : "CIOT";
}

type RequestResult = { status: string; refused: boolean; message: string | null };

/** Resposta da ANTT (pelo servidor) ou do banco (registro a mao) no mesmo formato. */
function requestResult(value: {
  status: string;
  refused?: boolean;
  message?: string | null;
}): RequestResult {
  return { status: value.status, refused: value.refused === true, message: value.message ?? null };
}

function ErrorBox({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      data-ciot-dialog-error
      className="rounded-2xl border border-destructive/25 bg-destructive/10 p-3 text-[12px] text-destructive"
    >
      {message}
    </p>
  );
}

function EnvironmentBanner({ environment }: { environment: CiotConference["environment"] }) {
  if (environment === "producao") {
    return (
      <div
        data-ciot-env="producao"
        className="flex items-start gap-2.5 rounded-2xl border border-warning/30 bg-warning/10 p-3 text-[12px] leading-relaxed text-foreground"
      >
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
        <span>
          <strong>Ambiente de produção.</strong> O CIOT gerado vale na fiscalização: só cancela até
          24 horas depois do início da viagem.
        </span>
      </div>
    );
  }
  return (
    <div
      data-ciot-env="homologacao"
      className="flex items-start gap-2.5 rounded-2xl border border-blue-500/30 bg-blue-500/10 p-3 text-[12px] leading-relaxed text-foreground"
    >
      <Info className="mt-0.5 size-4 shrink-0 text-blue-600 dark:text-blue-300" />
      <span>
        <strong>Ambiente de homologação.</strong> O CIOT é de teste e não vale na fiscalização.
      </span>
    </div>
  );
}

/** Piso minimo da ANTT (demanda 21): calculo, tabela usada e a confirmacao quando falta regra. */
function PisoPanel({
  conference,
  confirmed,
  onConfirm,
}: {
  conference: CiotConference;
  confirmed: boolean;
  onConfirm: (value: boolean) => void;
}) {
  const piso = conference.piso;
  const tone: DocTone =
    piso.situacao === "conforme"
      ? "success"
      : piso.situacao === "abaixo"
        ? "danger"
        : piso.situacao === "nao_aplica"
          ? "muted"
          : "warning";
  const lines: Array<[string, string]> = [];
  if (piso.piso !== null) lines.push(["Piso mínimo", formatPisoMoney(piso.piso)]);
  if (piso.valorFrete !== null) lines.push(["Valor do frete", formatPisoMoney(piso.valorFrete)]);
  if (piso.tabela)
    lines.push(["Tabela", `${piso.tabela}${piso.versao ? ` · ${piso.versao}` : ""}`]);
  if (piso.eixos !== null) lines.push(["Eixos", String(piso.eixos)]);
  if (piso.distanciaKm !== null) lines.push(["Distância", `${piso.distanciaKm} km`]);
  if (piso.retornoVazio) {
    lines.push([
      "Retorno vazio",
      piso.fatorRetorno !== null
        ? `fator ${piso.fatorRetorno.toLocaleString("pt-BR")}`
        : "sem regra",
    ]);
  }
  return (
    <section
      data-ciot-piso={piso.situacao}
      className={cn("space-y-2 rounded-2xl border p-3", DOC_TONE_CLASS[tone])}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Scale className="size-4 shrink-0" />
        <h4 className="text-[12.5px] font-bold">Piso mínimo do frete</h4>
        {piso.versaoTeste && (
          <Badge className={cn("px-2 py-0.5 text-[9px]", DOC_TONE_CLASS.info)}>
            Tabela de teste
          </Badge>
        )}
      </div>
      <p className="text-[12px] leading-relaxed" data-ciot-piso-message>
        {piso.mensagem}
      </p>
      {lines.length > 0 && (
        <dl className="grid gap-x-4 gap-y-0.5 text-[11.5px] sm:grid-cols-2">
          {lines.map(([label, value]) => (
            <div key={label} className="flex min-w-0 gap-1.5">
              <dt className="shrink-0 opacity-80">{label}:</dt>
              <dd className="min-w-0 truncate font-semibold" title={value}>
                {value}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {piso.fonte && <p className="text-[10.5px] opacity-80">Fonte: {piso.fonte}</p>}
      {conference.pisoConfirmation && (
        <Label
          htmlFor="ciot-piso-confirm"
          className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-current/20 bg-card/70 p-2.5 text-[12px] font-semibold text-foreground"
        >
          <Checkbox
            id="ciot-piso-confirm"
            data-ciot-piso-confirm
            checked={confirmed}
            onCheckedChange={(value) => onConfirm(value === true)}
            className="mt-0.5"
          />
          Conferi o valor do frete e quero declarar sem o cálculo do piso. A confirmação fica no
          histórico com o meu nome.
        </Label>
      )}
    </section>
  );
}

function ValidationNote({ validation }: { validation: CiotValidation | null }) {
  if (validation) {
    const checked = formatCiotDate(validation.checkedAt);
    return (
      <p
        data-ciot-validation-note="valida"
        className="flex items-start gap-2 rounded-2xl border border-border bg-surface-2/45 px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground"
      >
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-primary" />
        Transportador e {validation.plates.length} placa(s) liberados na ANTT
        {checked ? ` em ${checked}` : ""}
        {validation.checkedBy ? ` por ${validation.checkedBy}` : ""}. A validação vale por{" "}
        {CIOT_VALIDATION_HOURS} horas com as mesmas placas.
      </p>
    );
  }
  return (
    <p
      data-ciot-validation-note="pendente"
      className="flex items-start gap-2 rounded-2xl border border-border bg-surface-2/45 px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground"
    >
      <ShieldCheck className="mt-0.5 size-3.5 shrink-0" />
      Antes de declarar, o FrotaK consulta o transportador e a frota na ANTT. Se algo estiver
      irregular, a declaração não sai e o motivo aparece aqui.
    </p>
  );
}

/**
 * Conferencia antes de declarar (demandas 21 a 24) e declaracao em contingencia (29): a mesma
 * declaracao que o servidor envia, com a origem de cada dado, o piso minimo e as pendencias.
 */
export function CiotConferenceDialog({
  open,
  mode,
  freightId,
  previous,
  snapshot,
  onOpenChange,
  onFill,
  onDone,
}: {
  open: boolean;
  mode: "declare" | "contingency";
  freightId: string;
  /** CIOT rejeitado ou nao registrado que sera declarado de novo. */
  previous: CiotDocument | null;
  /** Para saber se ha validacao liberada que ainda vale para as placas desta conferencia. */
  snapshot: CiotSnapshot | null;
  onOpenChange: (open: boolean) => void;
  onFill: (field: string) => void;
  onDone: (result: { status: string; warning: string | null }) => void;
}) {
  const [conference, setConference] = useState<CiotConference | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [pisoConfirmed, setPisoConfirmed] = useState(false);
  const [justification, setJustification] = useState("");
  const [nonce, setNonce] = useState(0);
  const contingency = mode === "contingency";

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setSendError(null);
    setConfirmed(false);
    setPisoConfirmed(false);
    getSmartflowCiotConference(freightId)
      .then((value) => {
        if (!cancelled) setConference(value);
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, freightId, nonce]);

  useEffect(() => {
    if (!open) setJustification("");
  }, [open]);

  const bySection = useMemo(() => {
    const map = new Map<CteSection, Map<string, CteConferenceField[]>>();
    for (const field of conference?.fields ?? []) {
      const groups = map.get(field.section) ?? new Map<string, CteConferenceField[]>();
      const list = groups.get(field.group) ?? [];
      list.push(field);
      groups.set(field.group, list);
      map.set(field.section, groups);
    }
    return map;
  }, [conference]);

  const production = conference?.environment === "producao";
  const justificationLength = normalizeCiotText(justification).length;
  const justificationOk =
    !contingency ||
    (justificationLength >= CIOT_REASON_MIN && justificationLength <= CIOT_REASON_MAX);
  const canSend =
    !!conference?.ready &&
    !sending &&
    (!production || confirmed) &&
    (!conference.pisoConfirmation || pisoConfirmed) &&
    justificationOk;

  async function send() {
    if (!conference || !canSend) return;
    setSending(true);
    setSendError(null);
    const result = contingency
      ? await declareSmartflowCiotContingency({
          freightId,
          conference,
          justification,
          pisoConfirmed,
        })
      : await declareSmartflowCiot({ freightId, conference, pisoConfirmed });
    setSending(false);
    if (!result.ok) {
      setSendError(result.message);
      if (RELOAD_MESSAGES.includes(result.message)) setNonce((value) => value + 1);
      return;
    }
    onDone({ status: result.value.status, warning: result.value.warning });
    onOpenChange(false);
  }

  return (
    <Modal
      open={open}
      onOpenChange={(value) => !sending && onOpenChange(value)}
      title={
        contingency
          ? "Declarar o CIOT em contingência"
          : previous
            ? "Conferir e declarar o CIOT de novo"
            : "Conferir e declarar o CIOT"
      }
      description="Confira os dados antes do envio. O CIOT sai exatamente como está aqui."
      size="xl"
      footer={
        <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[11px] text-muted-foreground">
            {conference && !conference.ready
              ? `${conference.pendencias.length} ${conference.pendencias.length === 1 ? "pendência segura" : "pendências seguram"} a declaração.`
              : "Quem declarou e quando ficam no histórico."}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={sending}>
              Fechar
            </Button>
            <Button
              data-ciot-confirm={contingency ? "contingency" : "declare"}
              onClick={() => void send()}
              disabled={!canSend}
            >
              {sending ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" /> Enviando...
                </>
              ) : contingency ? (
                "Declarar em contingência"
              ) : previous ? (
                "Declarar de novo"
              ) : (
                "Declarar CIOT"
              )}
            </Button>
          </div>
        </div>
      }
    >
      <div
        data-ciot-conference={mode}
        data-ciot-fingerprint={conference?.fingerprint}
        className="space-y-4"
      >
        {loading && !conference && (
          <p className="inline-flex items-center gap-2 text-[12px] text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" /> Montando a declaração...
          </p>
        )}
        {loadError && (
          <p className="rounded-2xl border border-destructive/25 bg-destructive/10 p-3 text-[12px] text-destructive">
            Não foi possível montar a declaração: {loadError}
          </p>
        )}
        {conference && (
          <>
            <EnvironmentBanner environment={conference.environment} />

            {contingency && (
              <div
                data-ciot-contingency-info
                className="space-y-1 rounded-2xl border border-warning/35 bg-warning/10 p-3 text-[12px] leading-relaxed text-foreground"
              >
                <p className="flex items-center gap-2 font-bold">
                  <AlertTriangle className="size-4 text-warning" /> A ANTT está fora do ar
                </p>
                <p>
                  A declaração fica guardada com o mesmo identificador e o FrotaK transmite sozinho
                  assim que a ANTT voltar. O prazo para a transmissão é de 168 horas; depois disso,
                  regularize direto na ANTT.
                </p>
              </div>
            )}

            {previous && (previous.lastErrorMessage || previous.errors.length > 0) && (
              <div
                data-ciot-previous-error
                className="space-y-1 rounded-2xl border border-destructive/25 bg-destructive/10 p-3 text-[12px] text-destructive"
              >
                <p className="font-semibold">Motivo da declaração anterior</p>
                {previous.errors.length > 0 ? (
                  <ul className="list-disc space-y-0.5 pl-4">
                    {previous.errors.map((error, index) => (
                      <li key={`${error.codigo}-${index}`}>
                        {error.codigo ? `${error.codigo}: ` : ""}
                        {error.mensagem}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>{previous.lastErrorMessage}</p>
                )}
              </div>
            )}

            {conference.pendencias.length > 0 && (
              <div className="space-y-2 rounded-2xl border border-warning/35 bg-warning/10 p-3">
                <p className="flex items-center gap-2 text-[12.5px] font-bold text-foreground">
                  <AlertTriangle className="size-4 text-warning" /> Resolva antes de declarar
                </p>
                <ul className="space-y-1.5">
                  {conference.pendencias.map((item) => (
                    <li
                      key={item.id}
                      data-ciot-pendencia={item.id}
                      className="flex flex-col gap-1.5 rounded-xl bg-card/70 px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <span className="text-[12px] leading-relaxed text-foreground">
                        <strong>{item.label}:</strong> {item.message}
                      </span>
                      {item.field && item.editable && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="self-start sm:self-auto"
                          data-ciot-fill={item.field}
                          onClick={() => {
                            onOpenChange(false);
                            onFill(item.field!);
                          }}
                        >
                          Preencher
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {conference.avisos.length > 0 && (
              <div className="space-y-1.5 rounded-2xl border border-border bg-muted/40 p-3 text-[11.5px] leading-relaxed text-muted-foreground">
                <p className="flex items-center gap-1.5 font-semibold text-foreground">
                  <Info className="size-3.5" /> Avisos do cadastro (não seguram a declaração)
                </p>
                <ul className="space-y-1">
                  {conference.avisos.map((item) => (
                    <li key={item.id} data-ciot-aviso={item.id}>
                      {item.label}: {item.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <PisoPanel
              conference={conference}
              confirmed={pisoConfirmed}
              onConfirm={setPisoConfirmed}
            />

            {!contingency && (
              <ValidationNote
                validation={validValidation(snapshot, {
                  environment: conference.environment,
                  plates: conference.plates,
                })}
              />
            )}

            <div className="grid gap-3 lg:grid-cols-2">
              {SECTIONS.map((section) => {
                const groups = bySection.get(section);
                if (!groups) return null;
                return (
                  <section
                    key={section}
                    data-ciot-section={section}
                    className="space-y-2 rounded-2xl border border-border bg-surface-2/45 p-3"
                  >
                    <h4 className="text-[12.5px] font-bold text-foreground">
                      {CTE_SECTION_LABEL[section]}
                    </h4>
                    {[...groups.entries()].map(([group, fields]) => (
                      <div key={group} className="space-y-1">
                        <p className="label-tiny">{draftGroupLabel("ciot", group)}</p>
                        <dl className="divide-y divide-border/60">
                          {fields.map((field) => (
                            <div
                              key={field.key}
                              data-ciot-field={field.key}
                              className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2 py-1.5"
                            >
                              <dt className="text-[11.5px] text-muted-foreground">{field.label}</dt>
                              <dd className="min-w-0 space-y-0.5">
                                <p className="break-words text-[12px] font-semibold text-foreground">
                                  {field.value || "-"}
                                </p>
                                <p className="flex flex-wrap items-center gap-1.5">
                                  <Badge
                                    data-ciot-origin={field.origin}
                                    className={cn(
                                      "px-1.5 py-0 text-[9px]",
                                      DOC_TONE_CLASS[ORIGIN_TONE[field.origin]],
                                    )}
                                  >
                                    {CTE_ORIGIN_LABEL[field.origin]}
                                  </Badge>
                                  {field.source && (
                                    <span className="text-[10.5px] text-muted-foreground">
                                      {field.source}
                                    </span>
                                  )}
                                </p>
                              </dd>
                            </div>
                          ))}
                        </dl>
                      </div>
                    ))}
                  </section>
                );
              })}
            </div>

            {contingency && (
              <div className="space-y-2">
                <Label htmlFor="ciot-contingency-reason" className="text-[12px]">
                  Justificativa da contingência
                </Label>
                <Textarea
                  id="ciot-contingency-reason"
                  data-ciot-contingency-reason
                  value={justification}
                  onChange={(event) => setJustification(event.target.value)}
                  placeholder="Ex.: sistema da ANTT fora do ar e o caminhão precisa sair agora"
                  rows={3}
                  maxLength={CIOT_REASON_MAX + 50}
                  aria-invalid={justificationLength > 0 && !justificationOk}
                />
                <p
                  className={cn(
                    "text-[11px]",
                    justificationLength > 0 && !justificationOk
                      ? "text-destructive"
                      : "text-muted-foreground",
                  )}
                >
                  {justificationLength}/{CIOT_REASON_MAX} · mínimo de {CIOT_REASON_MIN} caracteres.
                  A justificativa vai para a ANTT e para o histórico.
                </p>
              </div>
            )}

            {production && conference.ready && (
              <Label
                htmlFor="ciot-confirm-production"
                className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-border p-3 text-[12px] font-semibold"
              >
                <Checkbox
                  id="ciot-confirm-production"
                  data-ciot-confirm-production
                  checked={confirmed}
                  onCheckedChange={(value) => setConfirmed(value === true)}
                  className="mt-0.5"
                />
                Conferi os dados e quero declarar o CIOT que vale na fiscalização.
              </Label>
            )}

            <ErrorBox message={sendError} />
          </>
        )}
      </div>
    </Modal>
  );
}

/**
 * Cancelamento (demanda 27): motivo de 15 a 255 caracteres. Direto na ANTT ate 24 horas do inicio
 * da viagem; o registrado a mao so sai do frete (o cancelamento na instituicao e feito la).
 */
export function CiotCancelDialog({
  doc,
  onOpenChange,
  onDone,
}: {
  doc: CiotDocument | null;
  onOpenChange: (open: boolean) => void;
  onDone: (result: { status: string; refused: boolean; message: string | null }) => void;
}) {
  const [reason, setReason] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const manual = !!doc && doc.provider !== "antt";
  const length = normalizeCiotText(reason).length;
  const problem = ciotCancelReasonProblem(reason);
  const deadline = formatCiotDate(doc?.cancelDeadline);

  useEffect(() => {
    setReason("");
    setAcknowledged(false);
    setError(null);
  }, [doc?.id]);

  async function submit() {
    if (!doc || problem || !acknowledged) return;
    setSaving(true);
    setError(null);
    const result = manual
      ? await cancelManualSmartflowCiot({ documentId: doc.id, reason })
      : await cancelSmartflowCiot({ documentId: doc.id, reason });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    const value = requestResult(result.value);
    onDone(value);
    if (value.status === "cancelado" || !value.refused) onOpenChange(false);
    else setError(value.message ?? "A ANTT recusou o cancelamento.");
  }

  return (
    <Modal
      open={!!doc}
      onOpenChange={(value) => !saving && onOpenChange(value)}
      title={`Cancelar ${ciotName(doc)}`}
      description={
        manual
          ? "Tira o CIOT registrado do frete. Cancele também na instituição onde ele foi gerado."
          : "O cancelamento vai para a ANTT e não pode ser desfeito."
      }
      size="md"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Voltar
          </Button>
          <Button
            variant="destructive"
            data-ciot-confirm="cancel"
            onClick={() => void submit()}
            disabled={saving || !!problem || !acknowledged}
          >
            {saving ? "Cancelando..." : "Cancelar CIOT"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {!manual && deadline && (
          <p
            data-ciot-cancel-deadline
            className="rounded-2xl border border-border bg-surface-2/45 px-3 py-2 text-[11.5px] text-muted-foreground"
          >
            A ANTT aceita o cancelamento até <strong className="text-foreground">{deadline}</strong>{" "}
            (24 horas depois do início da viagem).
          </p>
        )}
        <div className="space-y-2">
          <Label htmlFor="ciot-cancel-reason" className="text-[12px]">
            Motivo
          </Label>
          <Textarea
            id="ciot-cancel-reason"
            data-ciot-cancel-reason
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Ex.: viagem cancelada pelo cliente antes da saída"
            rows={3}
            maxLength={CIOT_REASON_MAX + 50}
            aria-invalid={length > 0 && !!problem}
          />
          <p
            className={cn(
              "text-[11px]",
              length > 0 && problem ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {length}/{CIOT_REASON_MAX} · mínimo de {CIOT_REASON_MIN} caracteres.
            {manual
              ? " O motivo vai para o histórico."
              : " O motivo vai para a ANTT e para o histórico."}
          </p>
        </div>
        <Label
          htmlFor="ciot-cancel-ack"
          className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-destructive/25 bg-destructive/5 p-3 text-[12px] font-semibold"
        >
          <Checkbox
            id="ciot-cancel-ack"
            data-ciot-cancel-ack
            checked={acknowledged}
            onCheckedChange={(value) => setAcknowledged(value === true)}
            className="mt-0.5"
          />
          Entendo que o cancelamento é definitivo. Se a viagem continuar, será preciso um novo CIOT.
        </Label>
        <ErrorBox message={error} />
      </div>
    </Modal>
  );
}

/** Encerramento (demanda 28): na ANTT pelo FrotaK, ou marcar o registrado a mao como encerrado. */
export function CiotCloseDialog({
  doc,
  onOpenChange,
  onDone,
}: {
  doc: CiotDocument | null;
  onOpenChange: (open: boolean) => void;
  onDone: (result: { status: string; refused: boolean; message: string | null }) => void;
}) {
  const [note, setNote] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const manual = !!doc && doc.provider !== "antt";
  const weight = doc?.currentValues?.pesoCarga ?? null;

  useEffect(() => {
    setNote("");
    setAcknowledged(false);
    setError(null);
  }, [doc?.id]);

  async function submit() {
    if (!doc || (manual && !acknowledged)) return;
    setSaving(true);
    setError(null);
    const result = manual
      ? await closeManualSmartflowCiot({ documentId: doc.id, note })
      : await closeSmartflowCiot(doc.id);
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    const value = requestResult(result.value);
    onDone(value);
    if (value.status === "encerrado") onOpenChange(false);
    else setError(value.message ?? "A ANTT não encerrou o CIOT.");
  }

  return (
    <Modal
      open={!!doc}
      onOpenChange={(value) => !saving && onOpenChange(value)}
      title={manual ? `Marcar ${ciotName(doc)} como encerrado` : `Encerrar ${ciotName(doc)}`}
      description={
        manual
          ? "Use depois de encerrar o CIOT na instituição onde ele foi gerado."
          : "A viagem terminou: o encerramento vai para a ANTT agora."
      }
      size="md"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Voltar
          </Button>
          <Button
            data-ciot-confirm="close"
            onClick={() => void submit()}
            disabled={saving || (manual && !acknowledged) || note.length > CIOT_NOTE_MAX}
          >
            {saving ? "Encerrando..." : manual ? "Marcar como encerrado" : "Encerrar na ANTT"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {!manual && (
          <div className="space-y-1 rounded-2xl border border-border bg-surface-2/45 px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground">
            <p>
              O FrotaK já encerra sozinho alguns minutos depois que a viagem termina. Use este botão
              se não quiser esperar ou se o encerramento automático falhou.
            </p>
            {doc?.operationType === "1" && weight && (
              <p data-ciot-close-weight>
                Peso total da carga informado à ANTT:{" "}
                <strong className="text-foreground">{formatCiotValue("pesoCarga", weight)}</strong>
              </p>
            )}
            <p>Se a ANTT recusar, o CIOT continua gerado e o motivo aparece no cartão.</p>
          </div>
        )}
        {manual && (
          <>
            <div className="space-y-2">
              <Label htmlFor="ciot-close-note" className="text-[12px]">
                Observação (opcional)
              </Label>
              <Textarea
                id="ciot-close-note"
                data-ciot-close-note
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="Ex.: encerrado na instituição em 30/12 às 18h"
                rows={2}
                maxLength={CIOT_NOTE_MAX + 20}
              />
            </div>
            <Label
              htmlFor="ciot-close-ack"
              className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-border p-3 text-[12px] font-semibold"
            >
              <Checkbox
                id="ciot-close-ack"
                data-ciot-close-ack
                checked={acknowledged}
                onCheckedChange={(value) => setAcknowledged(value === true)}
                className="mt-0.5"
              />
              Confirmo que o CIOT já foi encerrado onde ele foi gerado.
            </Label>
          </>
        )}
        <ErrorBox message={error} />
      </div>
    </Modal>
  );
}

/** Retificacao (demanda 26): so carga fracionada; valor, peso, natureza e tipo da carga. */
export function CiotRectifyDialog({
  doc,
  onOpenChange,
  onDone,
}: {
  doc: CiotDocument | null;
  onOpenChange: (open: boolean) => void;
  onDone: (result: { status: string; message: string | null }) => void;
}) {
  const [values, setValues] = useState<Partial<Record<CiotRectifyField, string>>>({});
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reasonLength = normalizeCiotText(reason).length;
  const reasonOk =
    reasonLength >= CIOT_RECTIFY_REASON_MIN && reasonLength <= CIOT_RECTIFY_REASON_MAX;
  const problems = CIOT_RECTIFY_FIELDS.map(({ key }) => {
    const raw = values[key];
    return raw && raw.trim() ? rectifyValueProblem(key, raw) : null;
  });

  useEffect(() => {
    setValues({});
    setReason("");
    setError(null);
  }, [doc?.id]);

  async function submit() {
    if (!doc || !reasonOk || problems.some(Boolean)) return;
    setSaving(true);
    setError(null);
    const result = await rectifySmartflowCiot({
      documentId: doc.id,
      current: doc.currentValues,
      values,
      reason,
    });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    onDone(result.value);
    if (result.value.status === "retificada") onOpenChange(false);
    else setError(result.value.message ?? "A ANTT não retificou o CIOT.");
  }

  return (
    <Modal
      open={!!doc}
      onOpenChange={(value) => !saving && onOpenChange(value)}
      title={`Retificar ${ciotName(doc)}`}
      description="Corrige valor, peso, natureza ou tipo da carga do CIOT gerado, sem cancelar."
      size="md"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Fechar
          </Button>
          <Button
            data-ciot-confirm="rectify"
            onClick={() => void submit()}
            disabled={saving || !reasonOk || problems.some(Boolean)}
          >
            {saving ? "Enviando..." : "Enviar retificação"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-[11.5px] text-muted-foreground">
          Preencha só o que muda. O antes e o depois ficam no histórico.
        </p>
        {CIOT_RECTIFY_FIELDS.map((field, index) => {
          const current = doc?.currentValues?.[field.key] ?? null;
          const id = `ciot-rectify-${field.key}`;
          return (
            <div key={field.key} className="space-y-1.5" data-ciot-rectify-field={field.key}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <Label htmlFor={id} className="text-[12px]">
                  {field.label}
                </Label>
                <span className="text-[11px] text-muted-foreground">
                  Atual:{" "}
                  <strong className="text-foreground">{formatCiotValue(field.key, current)}</strong>
                </span>
              </div>
              {field.key === "tipoCarga" ? (
                <Select
                  value={values.tipoCarga || undefined}
                  onValueChange={(next) => setValues((prev) => ({ ...prev, tipoCarga: next }))}
                >
                  <SelectTrigger id={id} data-ciot-rectify-input={field.key}>
                    <SelectValue placeholder="Sem mudança" />
                  </SelectTrigger>
                  <SelectContent>
                    {CARGO_TYPE_ANTT.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Input
                  id={id}
                  data-ciot-rectify-input={field.key}
                  value={values[field.key] ?? ""}
                  onChange={(event) =>
                    setValues((prev) => ({ ...prev, [field.key]: event.target.value }))
                  }
                  inputMode={field.key === "naturezaCarga" ? "numeric" : "decimal"}
                  maxLength={field.key === "naturezaCarga" ? 4 : 20}
                  placeholder="Sem mudança"
                  aria-invalid={!!problems[index]}
                />
              )}
              <p
                className={cn(
                  "text-[11px]",
                  problems[index] ? "text-destructive" : "text-muted-foreground",
                )}
              >
                {problems[index] ?? field.hint}
              </p>
            </div>
          );
        })}
        <div className="space-y-2">
          <Label htmlFor="ciot-rectify-reason" className="text-[12px]">
            Motivo da retificação
          </Label>
          <Textarea
            id="ciot-rectify-reason"
            data-ciot-rectify-reason
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Ex.: peso conferido na balança da entrega"
            rows={2}
            maxLength={CIOT_RECTIFY_REASON_MAX + 20}
            aria-invalid={reasonLength > 0 && !reasonOk}
          />
          <p
            className={cn(
              "text-[11px]",
              reasonLength > 0 && !reasonOk ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {reasonLength}/{CIOT_RECTIFY_REASON_MAX} · mínimo de {CIOT_RECTIFY_REASON_MIN}{" "}
            caracteres.
          </p>
        </div>
        <ErrorBox message={error} />
      </div>
    </Modal>
  );
}

const PROOF_ACCEPT = "application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp";

/**
 * Registro a mao (U2 e demanda 29): CIOT da instituicao de pagamento (terceiro) ou gerado fora do
 * FrotaK, com o comprovante. Trocar um registrado pede o motivo e cancela o anterior no historico.
 */
export function CiotManualDialog({
  open,
  tenantId,
  freightId,
  ipef,
  replacing,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  tenantId: string;
  freightId: string;
  ipef: boolean;
  replacing: CiotDocument | null;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState("");
  const [institution, setInstitution] = useState("");
  const [responsible, setResponsible] = useState("");
  const [note, setNote] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [replaceReason, setReplaceReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setCode("");
    setInstitution("");
    setResponsible("");
    setNote("");
    setFile(null);
    setReplaceReason("");
    setTouched(false);
    setError(null);
  }, [open, replacing?.id]);

  const problems = registerCiotProblems({
    ipef,
    code,
    institution,
    responsibleTaxId: responsible,
    note,
    file,
    replace: replacing ? { documentId: replacing.id, reason: replaceReason } : null,
  });
  const show = (key: string) => (touched ? problems[key] : undefined);

  async function submit() {
    setTouched(true);
    if (Object.keys(problems).length || !file) return;
    setSaving(true);
    setError(null);
    const result = await registerSmartflowCiot({
      tenantId,
      freightId,
      ipef,
      code,
      institution,
      responsibleTaxId: responsible,
      note,
      file,
      replace: replacing ? { documentId: replacing.id, reason: replaceReason } : null,
    });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    onDone();
    onOpenChange(false);
  }

  return (
    <Modal
      open={open}
      onOpenChange={(value) => !saving && onOpenChange(value)}
      title={replacing ? `Trocar ${ciotName(replacing)}` : "Registrar o CIOT"}
      description={
        ipef
          ? "Frete com terceiro: o CIOT é gerado pela instituição de pagamento (IPEF). Registre aqui o código e o comprovante."
          : "CIOT gerado fora do FrotaK: registre o código e o comprovante."
      }
      size="md"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Fechar
          </Button>
          <Button data-ciot-confirm="manual" onClick={() => void submit()} disabled={saving}>
            {saving ? "Registrando..." : replacing ? "Trocar CIOT" : "Registrar CIOT"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4" data-ciot-manual-form={ipef ? "ipef" : "upload"}>
        <div className="space-y-1.5">
          <Label htmlFor="ciot-manual-code" className="text-[12px]">
            Código do CIOT
          </Label>
          <Input
            id="ciot-manual-code"
            data-ciot-manual="code"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            inputMode="numeric"
            maxLength={24}
            placeholder="0000.0000.0000-0000"
            aria-invalid={!!show("code")}
          />
          <p
            className={cn(
              "text-[11px]",
              show("code") ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {show("code") ?? "12 dígitos do CIOT, mais os 4 do código verificador se tiver."}
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="ciot-manual-institution" className="text-[12px]">
              Instituição de pagamento{ipef ? "" : " (opcional)"}
            </Label>
            <Input
              id="ciot-manual-institution"
              data-ciot-manual="institution"
              value={institution}
              onChange={(event) => setInstitution(event.target.value)}
              maxLength={130}
              placeholder="Ex.: Repom, Pamcard, NDD"
              aria-invalid={!!show("institution")}
            />
            {show("institution") && (
              <p className="text-[11px] text-destructive">{show("institution")}</p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ciot-manual-responsible" className="text-[12px]">
              CNPJ ou CPF do responsável{ipef ? "" : " (opcional)"}
            </Label>
            <Input
              id="ciot-manual-responsible"
              data-ciot-manual="responsible"
              value={responsible}
              onChange={(event) => setResponsible(event.target.value)}
              inputMode="numeric"
              maxLength={20}
              aria-invalid={!!show("responsibleTaxId")}
            />
            <p
              className={cn(
                "text-[11px]",
                show("responsibleTaxId") ? "text-destructive" : "text-muted-foreground",
              )}
            >
              {show("responsibleTaxId") ?? "Quem gerou o CIOT na instituição."}
            </p>
          </div>
        </div>
        <div className="space-y-1.5">
          <Label className="text-[12px]">Comprovante</Label>
          <input
            ref={fileInput}
            type="file"
            accept={PROOF_ACCEPT}
            className="hidden"
            data-ciot-manual-file-input
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              event.target.value = "";
            }}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-ciot-manual="file"
              onClick={() => fileInput.current?.click()}
            >
              <Paperclip className="size-3.5" /> {file ? "Trocar arquivo" : "Escolher arquivo"}
            </Button>
            <span
              className="min-w-0 truncate text-[11.5px] text-muted-foreground"
              data-ciot-manual-file-name
            >
              {file ? file.name : "PDF ou imagem (JPG, PNG ou WebP) de até 20 MB."}
            </span>
          </div>
          {show("file") && <p className="text-[11px] text-destructive">{show("file")}</p>}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ciot-manual-note" className="text-[12px]">
            Observação (opcional)
          </Label>
          <Textarea
            id="ciot-manual-note"
            data-ciot-manual="note"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={2}
            maxLength={CIOT_NOTE_MAX + 20}
          />
          {show("note") && <p className="text-[11px] text-destructive">{show("note")}</p>}
        </div>
        {replacing && (
          <div className="space-y-1.5">
            <Label htmlFor="ciot-manual-replace" className="text-[12px]">
              Motivo da troca
            </Label>
            <Textarea
              id="ciot-manual-replace"
              data-ciot-manual="replace"
              value={replaceReason}
              onChange={(event) => setReplaceReason(event.target.value)}
              placeholder="Ex.: a instituição gerou um novo CIOT com o valor corrigido"
              rows={2}
              maxLength={CIOT_REASON_MAX + 50}
              aria-invalid={!!show("replace")}
            />
            <p
              className={cn(
                "text-[11px]",
                show("replace") ? "text-destructive" : "text-muted-foreground",
              )}
            >
              {show("replace") ??
                `O CIOT anterior fica cancelado no histórico. ${CIOT_REASON_MIN} a ${CIOT_REASON_MAX} caracteres.`}
            </p>
          </div>
        )}
        <ErrorBox message={error} />
      </div>
    </Modal>
  );
}
