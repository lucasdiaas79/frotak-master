import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CalendarDays, Info, Loader2, MapPin, Truck } from "lucide-react";
import { Modal } from "@/components/Modal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { normalizeCancelReason } from "@/modules/smartflow-docs/application/cte";
import {
  MDFE_CANCEL_REASON_MAX,
  MDFE_CANCEL_REASON_MIN,
  mdfeCancelReasonProblem,
} from "@/modules/smartflow-docs/application/mdfe";
import type { MdfeCloseReply } from "@/modules/smartflow-docs/application/ports";
import {
  cancelSmartflowMdfe,
  closeSmartflowMdfe,
  emitSmartflowMdfe,
  getSmartflowMdfeConference,
} from "@/modules/smartflow-docs/container";
import {
  CTE_ORIGIN_LABEL,
  CTE_SECTION_LABEL,
  type CteFieldOrigin,
  type CteSection,
} from "@/modules/smartflow-docs/domain/cteMapping";
import { formatAccessKey } from "@/modules/smartflow-docs/domain/documents";
import { draftGroupLabel } from "@/modules/smartflow-docs/domain/draftCatalog";
import { smartflowErrorMessage } from "@/modules/smartflow-docs/domain/errors";
import {
  mdfeCloseDefaultDate,
  mdfeCloseProblem,
  mdfeDisplayName,
  type MdfeDocument,
  type MdfePlace,
} from "@/modules/smartflow-docs/domain/mdfe";
import {
  mdfeChangedFields,
  type MdfeConference,
  type MdfeConferenceField,
} from "@/modules/smartflow-docs/domain/mdfeMapping";
import type { DocTone } from "@/modules/smartflow-docs/domain/microstatus";
import { MunicipalityPicker } from "@/modules/smartflow-docs/ui/MunicipalityPicker";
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
  smartflowErrorMessage("SMARTFLOW_MDFE_CHANGED"),
  smartflowErrorMessage("SMARTFLOW_MDFE_NOT_READY"),
];

const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });

function formatDate(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : dateTime.format(date);
}

function EnvironmentBanner({ environment }: { environment: MdfeConference["environment"] }) {
  if (environment === "producao") {
    return (
      <div
        data-mdfe-env="producao"
        className="flex items-start gap-2.5 rounded-2xl border border-warning/30 bg-warning/10 p-3 text-[12px] leading-relaxed text-foreground"
      >
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
        <span>
          <strong>Ambiente de produção.</strong> O MDF-e autorizado tem valor fiscal: cancela só nas
          24 horas seguintes e precisa ser encerrado no fim da viagem.
        </span>
      </div>
    );
  }
  return (
    <div
      data-mdfe-env="homologacao"
      className="flex items-start gap-2.5 rounded-2xl border border-blue-500/30 bg-blue-500/10 p-3 text-[12px] leading-relaxed text-foreground"
    >
      <Info className="mt-0.5 size-4 shrink-0 text-blue-600 dark:text-blue-300" />
      <span>
        <strong>Ambiente de homologação.</strong> O MDF-e é de teste e não tem valor fiscal.
      </span>
    </div>
  );
}

/** Resumo do que vai no MDF-e: composicao, percurso e documentos vinculados (30). */
function CompositionSummary({ conference }: { conference: MdfeConference }) {
  const payload = conference.payload;
  const unload = Array.isArray(payload.municipios_descarregamento)
    ? (payload.municipios_descarregamento as Array<Record<string, unknown>>)
    : [];
  const ctes = unload.flatMap((item) =>
    Array.isArray(item.conhecimentos_transporte)
      ? (item.conhecimentos_transporte as Array<{ chave_cte?: string }>)
      : [],
  );
  const nfes = unload.flatMap((item) =>
    Array.isArray(item.notas_fiscais) ? (item.notas_fiscais as Array<{ chave_nfe?: string }>) : [],
  );
  const road =
    payload.modal_rodoviario && typeof payload.modal_rodoviario === "object"
      ? (payload.modal_rodoviario as Record<string, unknown>)
      : {};
  const trailers = Array.isArray(road.veiculos_reboque)
    ? (road.veiculos_reboque as Array<{ placa?: string }>)
    : [];
  const drivers = Array.isArray(road.condutores)
    ? (road.condutores as Array<{ nome?: string }>)
    : [];
  const ciot = Array.isArray(road.ciot) ? (road.ciot as Array<{ ciot?: string }>) : [];
  const route = [
    String(payload.uf_inicio ?? ""),
    ...(Array.isArray(payload.percursos)
      ? (payload.percursos as Array<{ uf_percurso?: string }>).map((item) =>
          String(item.uf_percurso ?? ""),
        )
      : []),
    String(payload.uf_fim ?? ""),
  ].filter(Boolean);
  const keys = ctes.length
    ? ctes.map((item) => ({ kind: "CT-e", key: item.chave_cte ?? "" }))
    : nfes.map((item) => ({ kind: "NF-e", key: item.chave_nfe ?? "" }));
  return (
    <div
      data-mdfe-composition
      className="grid gap-2 rounded-2xl border border-border bg-surface-2/45 p-3 text-[11.5px] sm:grid-cols-2"
    >
      <div className="space-y-1">
        <p className="label-tiny">Composição do frete</p>
        <p className="flex flex-wrap items-center gap-1.5 font-semibold text-foreground">
          <Truck className="size-3.5 text-primary" />
          <span data-mdfe-plate>{String(road.placa_veiculo ?? "-")}</span>
          {trailers.map((item) => (
            <Badge
              key={item.placa}
              data-mdfe-trailer={item.placa}
              className={cn("px-1.5 py-0 text-[9.5px]", DOC_TONE_CLASS.muted)}
            >
              {item.placa}
            </Badge>
          ))}
        </p>
        <p className="text-muted-foreground" data-mdfe-drivers>
          Motorista: {drivers.map((item) => item.nome).join(", ") || "-"}
        </p>
        <p className="text-muted-foreground" data-mdfe-route>
          Percurso: {route.join(" → ") || "-"}
        </p>
      </div>
      <div className="min-w-0 space-y-1">
        <p className="label-tiny">Documentos vinculados</p>
        <ul className="space-y-0.5">
          {keys.map((item) => (
            <li
              key={item.key}
              data-mdfe-linked={item.kind === "CT-e" ? "cte" : "nfe"}
              className="break-words font-mono text-[10.5px] text-foreground"
            >
              {item.kind} {formatAccessKey(item.key)}
            </li>
          ))}
          {ciot.map((item) => (
            <li key={item.ciot} data-mdfe-linked="ciot" className="font-mono text-[10.5px]">
              CIOT {item.ciot}
            </li>
          ))}
          {keys.length === 0 && ciot.length === 0 && (
            <li className="text-muted-foreground">Nenhum documento ainda.</li>
          )}
        </ul>
      </div>
    </div>
  );
}

/**
 * Conferencia antes de emitir (demandas 30 e 31): o mesmo JSON que o servidor envia, com a
 * composicao do frete, o CT-e e o CIOT vinculados e a origem de cada dado. Pendencia segura o envio.
 */
export function MdfeConferenceDialog({
  open,
  freightId,
  previous,
  onOpenChange,
  onFill,
  onIssued,
}: {
  open: boolean;
  freightId: string;
  /** MDF-e rejeitado ou nao enviado que sera enviado de novo (mesma referencia). */
  previous: MdfeDocument | null;
  onOpenChange: (open: boolean) => void;
  onFill: (field: string) => void;
  onIssued: (result: { status: string; warning: string | null }) => void;
}) {
  const [conference, setConference] = useState<MdfeConference | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setSendError(null);
    setConfirmed(false);
    getSmartflowMdfeConference(freightId)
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

  const bySection = useMemo(() => {
    const map = new Map<CteSection, Map<string, MdfeConferenceField[]>>();
    for (const field of conference?.fields ?? []) {
      const groups = map.get(field.section) ?? new Map<string, MdfeConferenceField[]>();
      const list = groups.get(field.group) ?? [];
      list.push(field);
      groups.set(field.group, list);
      map.set(field.section, groups);
    }
    return map;
  }, [conference]);

  const changed = conference ? mdfeChangedFields(conference) : [];
  const production = conference?.environment === "producao";
  const canSend = !!conference?.ready && !sending && (!production || confirmed);

  async function send() {
    if (!conference || !canSend) return;
    setSending(true);
    setSendError(null);
    const result = await emitSmartflowMdfe({ freightId, conference });
    setSending(false);
    if (!result.ok) {
      setSendError(result.message);
      // Outra pessoa mudou um dado: a conferencia volta com o que vale agora.
      if (RELOAD_MESSAGES.includes(result.message)) setNonce((value) => value + 1);
      return;
    }
    onIssued({ status: result.value.status, warning: result.value.warning ?? null });
    onOpenChange(false);
  }

  return (
    <Modal
      open={open}
      onOpenChange={(value) => !sending && onOpenChange(value)}
      title={previous ? "Conferir e enviar o MDF-e de novo" : "Conferir e emitir o MDF-e"}
      description="O MDF-e vem preenchido com o CT-e, o CIOT e a composição do frete. Confira e envie."
      size="xl"
      footer={
        <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[11px] text-muted-foreground">
            {conference && !conference.ready
              ? `${conference.pendencias.length} ${conference.pendencias.length === 1 ? "pendência segura" : "pendências seguram"} o envio.`
              : "Quem enviou e quando ficam no histórico."}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={sending}>
              Fechar
            </Button>
            <Button data-mdfe-confirm="emit" onClick={() => void send()} disabled={!canSend}>
              {sending ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" /> Enviando...
                </>
              ) : previous ? (
                "Enviar de novo"
              ) : (
                "Emitir MDF-e"
              )}
            </Button>
          </div>
        </div>
      }
    >
      <div
        data-mdfe-conference
        data-mdfe-fingerprint={conference?.fingerprint}
        data-mdfe-ready={conference ? String(conference.ready) : undefined}
        className="space-y-4"
      >
        {loading && !conference && (
          <p className="inline-flex items-center gap-2 text-[12px] text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" /> Montando o MDF-e...
          </p>
        )}
        {loadError && (
          <p className="rounded-2xl border border-destructive/25 bg-destructive/10 p-3 text-[12px] text-destructive">
            Não foi possível montar o MDF-e: {loadError}
          </p>
        )}
        {conference && (
          <>
            <EnvironmentBanner environment={conference.environment} />

            {previous && (previous.lastErrorMessage || previous.errors.length > 0) && (
              <div
                data-mdfe-previous-error
                className="space-y-1 rounded-2xl border border-destructive/25 bg-destructive/10 p-3 text-[12px] text-destructive"
              >
                <p className="font-semibold">Motivo do envio anterior</p>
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
                  <p>
                    {previous.lastErrorCode ? `${previous.lastErrorCode}: ` : ""}
                    {previous.lastErrorMessage}
                  </p>
                )}
              </div>
            )}

            <CompositionSummary conference={conference} />

            {conference.pendencias.length > 0 && (
              <div className="space-y-2 rounded-2xl border border-warning/35 bg-warning/10 p-3">
                <p className="flex items-center gap-2 text-[12.5px] font-bold text-foreground">
                  <AlertTriangle className="size-4 text-warning" /> Resolva antes de emitir
                </p>
                <ul className="space-y-1.5">
                  {conference.pendencias.map((item) => (
                    <li
                      key={item.id}
                      data-mdfe-pendencia={item.id}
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
                          data-mdfe-fill={item.field}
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
                  <Info className="size-3.5" /> Avisos do cadastro (não seguram o envio)
                </p>
                <ul className="space-y-1">
                  {conference.avisos.map((item) => (
                    <li key={item.id} data-mdfe-aviso={item.id}>
                      {item.label}: {item.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {changed.length > 0 && (
              <p
                data-mdfe-changed
                className="rounded-2xl border border-border bg-surface-2/45 px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground"
              >
                Digitado ou alterado só neste frete:{" "}
                {changed.map((field) => field.spec.label).join(", ")}.
              </p>
            )}

            <div className="grid gap-3 lg:grid-cols-2">
              {SECTIONS.map((section) => {
                const groups = bySection.get(section);
                if (!groups) return null;
                return (
                  <section
                    key={section}
                    data-mdfe-section={section}
                    className="space-y-2 rounded-2xl border border-border bg-surface-2/45 p-3"
                  >
                    <h4 className="text-[12.5px] font-bold text-foreground">
                      {CTE_SECTION_LABEL[section]}
                    </h4>
                    {[...groups.entries()].map(([group, fields]) => (
                      <div key={group} className="space-y-1">
                        <p className="label-tiny">{draftGroupLabel("mdfe", group)}</p>
                        <dl className="divide-y divide-border/60">
                          {fields.map((field) => (
                            <div
                              key={field.key}
                              data-mdfe-field={field.key}
                              className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2 py-1.5"
                            >
                              <dt className="text-[11.5px] text-muted-foreground">{field.label}</dt>
                              <dd className="min-w-0 space-y-0.5">
                                <p className="break-words text-[12px] font-semibold text-foreground">
                                  {field.value || "-"}
                                </p>
                                <p className="flex flex-wrap items-center gap-1.5">
                                  <Badge
                                    data-mdfe-origin={field.origin}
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

            {production && conference.ready && (
              <Label
                htmlFor="mdfe-confirm-production"
                className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-border p-3 text-[12px] font-semibold"
              >
                <Checkbox
                  id="mdfe-confirm-production"
                  data-mdfe-confirm-production
                  checked={confirmed}
                  onCheckedChange={(value) => setConfirmed(value === true)}
                  className="mt-0.5"
                />
                Conferi os dados e quero emitir o MDF-e com valor fiscal.
              </Label>
            )}

            {sendError && (
              <p
                data-mdfe-send-error
                className="rounded-2xl border border-destructive/25 bg-destructive/10 p-3 text-[12px] text-destructive"
              >
                {sendError}
              </p>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

/** Cancelamento (35): justificativa, prazo de 24 horas e confirmacao do definitivo. */
export function MdfeCancelDialog({
  doc,
  onOpenChange,
  onDone,
}: {
  doc: MdfeDocument | null;
  onOpenChange: (open: boolean) => void;
  onDone: (result: { status: string; refused: boolean; message: string | null }) => void;
}) {
  const [reason, setReason] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const length = normalizeCancelReason(reason).length;
  const problem = mdfeCancelReasonProblem(reason);
  const deadline = formatDate(doc?.cancelDeadline);

  useEffect(() => {
    setReason("");
    setAcknowledged(false);
    setError(null);
  }, [doc?.id]);

  async function submit() {
    if (!doc || problem || !acknowledged) return;
    setSaving(true);
    setError(null);
    const result = await cancelSmartflowMdfe({ documentId: doc.id, reason });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    onDone(result.value);
    if (result.value.refused) {
      setError(result.value.message ?? "A SEFAZ recusou o cancelamento.");
      return;
    }
    onOpenChange(false);
  }

  return (
    <Modal
      open={!!doc}
      onOpenChange={(value) => !saving && onOpenChange(value)}
      title={`Cancelar ${mdfeDisplayName(doc)}`}
      description="Cancelar é para a viagem que não vai acontecer. Viagem feita se encerra, não se cancela."
      size="md"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Voltar
          </Button>
          <Button
            variant="destructive"
            data-mdfe-confirm="cancel"
            onClick={() => void submit()}
            disabled={saving || !!problem || !acknowledged}
          >
            {saving ? "Cancelando..." : "Cancelar MDF-e"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {doc?.accessKey && (
          <p className="break-words rounded-2xl border border-border bg-surface-2/45 px-3 py-2 font-mono text-[11px] text-muted-foreground">
            {formatAccessKey(doc.accessKey)}
          </p>
        )}
        {deadline && (
          <p
            data-mdfe-cancel-deadline
            className="flex items-start gap-2 rounded-2xl border border-warning/30 bg-warning/10 px-3 py-2 text-[11.5px] leading-relaxed text-foreground"
          >
            <CalendarDays className="mt-0.5 size-3.5 shrink-0 text-warning" />A SEFAZ aceita o
            cancelamento até {deadline}.
          </p>
        )}
        <div className="space-y-2">
          <Label htmlFor="mdfe-cancel-reason" className="text-[12px]">
            Justificativa
          </Label>
          <Textarea
            id="mdfe-cancel-reason"
            data-mdfe-cancel-reason
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Ex.: viagem cancelada antes da saída do caminhão"
            rows={3}
            maxLength={MDFE_CANCEL_REASON_MAX + 50}
            aria-invalid={length > 0 && !!problem}
          />
          <p
            className={cn(
              "text-[11px]",
              length > 0 && problem ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {length}/{MDFE_CANCEL_REASON_MAX} · mínimo de {MDFE_CANCEL_REASON_MIN} caracteres. A
            justificativa vai para a SEFAZ e para o histórico.
          </p>
        </div>
        <Label
          htmlFor="mdfe-cancel-ack"
          className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-destructive/25 bg-destructive/5 p-3 text-[12px] font-semibold"
        >
          <Checkbox
            id="mdfe-cancel-ack"
            data-mdfe-cancel-ack
            checked={acknowledged}
            onCheckedChange={(value) => setAcknowledged(value === true)}
            className="mt-0.5"
          />
          Entendo que o cancelamento é definitivo e que a viagem não segue com este MDF-e.
        </Label>
        {error && (
          <p
            data-mdfe-dialog-error
            className="rounded-2xl border border-destructive/25 bg-destructive/10 p-3 text-[12px] text-destructive"
          >
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

/**
 * Encerramento (36): municipio e UF de encerramento (padrao: descarregamento declarado) e a data
 * (padrao hoje). Recusa da SEFAZ fica pendente com o motivo; falha tecnica tenta de novo sozinha.
 */
export function MdfeCloseDialog({
  doc,
  today,
  onOpenChange,
  onDone,
}: {
  doc: MdfeDocument | null;
  today: string;
  onOpenChange: (open: boolean) => void;
  onDone: (result: MdfeCloseReply) => void;
}) {
  const [place, setPlace] = useState<MdfePlace | null>(null);
  const [code, setCode] = useState("");
  const [date, setDate] = useState(today);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const initial = doc?.close?.local ?? doc?.unloadPlace ?? null;
    setPlace(initial);
    setCode(initial?.codigo ?? "");
    setDate(doc ? mdfeCloseDefaultDate(doc, today) : today);
    setError(null);
  }, [doc?.id, doc, today]);

  const problem = doc ? mdfeCloseProblem(doc, { place, date }, today) : "local";
  const problemText =
    problem === "data_futura"
      ? "A data do encerramento não pode ser depois de hoje."
      : problem === "data_anterior"
        ? "A data do encerramento não pode ser antes da autorização do MDF-e."
        : null;

  async function submit() {
    if (!doc || problem) return;
    setSaving(true);
    setError(null);
    const result = await closeSmartflowMdfe({ document: doc, place, date, today });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    onDone(result.value);
    if (result.value.refused || result.value.retrying) {
      setError(result.value.message ?? "A SEFAZ não confirmou o encerramento.");
      return;
    }
    onOpenChange(false);
  }

  const declared = doc?.unloadPlace;

  return (
    <Modal
      open={!!doc}
      onOpenChange={(value) => !saving && onOpenChange(value)}
      title={`Encerrar ${mdfeDisplayName(doc)}`}
      description="Encerrar conclui a viagem na SEFAZ. Não é cancelamento: o MDF-e continua válido."
      size="md"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Voltar
          </Button>
          <Button
            data-mdfe-confirm="close"
            onClick={() => void submit()}
            disabled={saving || !!problem}
          >
            {saving ? "Encerrando..." : "Encerrar MDF-e"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {doc?.accessKey && (
          <p className="break-words rounded-2xl border border-border bg-surface-2/45 px-3 py-2 font-mono text-[11px] text-muted-foreground">
            {formatAccessKey(doc.accessKey)}
          </p>
        )}
        {doc?.close?.situacao === "recusado" && doc.close.mensagem && (
          <p
            data-mdfe-close-previous
            className="rounded-2xl border border-destructive/25 bg-destructive/10 px-3 py-2 text-[11.5px] text-destructive"
          >
            Recusa anterior{doc.close.statusSefaz ? ` (${doc.close.statusSefaz})` : ""}:{" "}
            {doc.close.mensagem}
          </p>
        )}
        <div className="space-y-2">
          <Label htmlFor="mdfe-close-place" className="flex items-center gap-1.5 text-[12px]">
            <MapPin className="size-3.5" /> Município de encerramento
          </Label>
          <MunicipalityPicker
            id="mdfe-close-place"
            value={code}
            ufHint={place?.uf ?? declared?.uf ?? null}
            onChange={setCode}
            onSelect={(item) =>
              setPlace(item ? { codigo: item.code, nome: item.name, uf: item.uf } : null)
            }
          />
          {declared && (
            <p className="text-[11px] text-muted-foreground" data-mdfe-close-declared>
              Descarregamento declarado no MDF-e: {declared.nome}/{declared.uf}.
            </p>
          )}
        </div>
        <div className="space-y-2">
          <Label htmlFor="mdfe-close-date" className="text-[12px]">
            Data do encerramento
          </Label>
          <Input
            id="mdfe-close-date"
            data-mdfe-close-date
            type="date"
            value={date}
            max={today}
            onChange={(event) => setDate(event.target.value)}
            aria-invalid={!!problemText}
          />
          {problemText && (
            <p className="text-[11px] text-destructive" data-mdfe-close-problem>
              {problemText}
            </p>
          )}
        </div>
        {error && (
          <p
            data-mdfe-dialog-error
            className="rounded-2xl border border-destructive/25 bg-destructive/10 p-3 text-[12px] text-destructive"
          >
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
