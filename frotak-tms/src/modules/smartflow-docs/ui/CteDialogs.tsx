import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Info, Loader2, ShieldCheck } from "lucide-react";
import { Modal } from "@/components/Modal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  CTE_CANCEL_REASON_MAX,
  CTE_CANCEL_REASON_MIN,
  cancelReasonProblem,
  normalizeCancelReason,
} from "@/modules/smartflow-docs/application/cte";
import {
  cancelSmartflowCte,
  correctSmartflowCte,
  emitSmartflowCte,
  getSmartflowCteConference,
} from "@/modules/smartflow-docs/container";
import type { CteCorrection, CteDocument } from "@/modules/smartflow-docs/domain/cte";
import {
  CTE_CORRECTION_BLOCKED,
  CTE_CORRECTION_FIELDS,
  CTE_CORRECTION_LIMIT,
  checkCorrection,
  correctionField,
  sentValue,
} from "@/modules/smartflow-docs/domain/cteCorrection";
import {
  CTE_ORIGIN_LABEL,
  CTE_SECTION_LABEL,
  cteChangedFields,
  type CteConference,
  type CteConferenceField,
  type CteFieldOrigin,
  type CteSection,
} from "@/modules/smartflow-docs/domain/cteMapping";
import { formatAccessKey } from "@/modules/smartflow-docs/domain/documents";
import { draftGroupLabel } from "@/modules/smartflow-docs/domain/draftCatalog";
import { smartflowErrorMessage } from "@/modules/smartflow-docs/domain/errors";
import type { DocTone } from "@/modules/smartflow-docs/domain/microstatus";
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
  smartflowErrorMessage("SMARTFLOW_CTE_CHANGED"),
  smartflowErrorMessage("SMARTFLOW_CTE_NOT_READY"),
];

function cteName(doc: CteDocument | null) {
  if (!doc) return "CT-e";
  return doc.number ? `CT-e nº ${doc.number}${doc.series ? `/${doc.series}` : ""}` : "CT-e";
}

function EnvironmentBanner({ environment }: { environment: CteConference["environment"] }) {
  if (environment === "producao") {
    return (
      <div
        data-cte-env="producao"
        className="flex items-start gap-2.5 rounded-2xl border border-warning/30 bg-warning/10 p-3 text-[12px] leading-relaxed text-foreground"
      >
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
        <span>
          <strong>Ambiente de produção.</strong> O CT-e autorizado tem valor fiscal: só cancela
          dentro do prazo da SEFAZ.
        </span>
      </div>
    );
  }
  return (
    <div
      data-cte-env="homologacao"
      className="flex items-start gap-2.5 rounded-2xl border border-blue-500/30 bg-blue-500/10 p-3 text-[12px] leading-relaxed text-foreground"
    >
      <Info className="mt-0.5 size-4 shrink-0 text-blue-600 dark:text-blue-300" />
      <span>
        <strong>Ambiente de homologação.</strong> O CT-e é de teste e não tem valor fiscal.
      </span>
    </div>
  );
}

/**
 * Conferencia antes de emitir (demanda 12): o mesmo JSON que o servidor envia, separado em
 * operacao e fiscal, com a origem de cada dado. Pendencia segura o botao e leva ao campo.
 */
export function CteConferenceDialog({
  open,
  freightId,
  previous,
  onOpenChange,
  onFill,
  onIssued,
}: {
  open: boolean;
  freightId: string;
  /** CT-e rejeitado ou nao enviado que sera enviado de novo (mesma referencia). */
  previous: CteDocument | null;
  onOpenChange: (open: boolean) => void;
  onFill: (field: string) => void;
  onIssued: (result: { status: string; warning: string | null }) => void;
}) {
  const [conference, setConference] = useState<CteConference | null>(null);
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
    getSmartflowCteConference(freightId)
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

  const changed = conference ? cteChangedFields(conference) : [];
  const production = conference?.environment === "producao";
  const canSend = !!conference?.ready && !sending && (!production || confirmed);

  async function send() {
    if (!conference || !canSend) return;
    setSending(true);
    setSendError(null);
    const result = await emitSmartflowCte({ freightId, conference });
    setSending(false);
    if (!result.ok) {
      setSendError(result.message);
      // Outra pessoa mudou um dado: a conferencia volta com o que vale agora.
      if (RELOAD_MESSAGES.includes(result.message)) setNonce((value) => value + 1);
      return;
    }
    onIssued({ status: result.value.status, warning: result.value.warning });
    onOpenChange(false);
  }

  return (
    <Modal
      open={open}
      onOpenChange={(value) => !sending && onOpenChange(value)}
      title={previous ? "Conferir e enviar o CT-e de novo" : "Conferir e emitir o CT-e"}
      description="Confira os dados antes do envio. O CT-e sai exatamente como está aqui."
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
            <Button data-cte-confirm="emit" onClick={() => void send()} disabled={!canSend}>
              {sending ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" /> Enviando...
                </>
              ) : previous ? (
                "Enviar de novo"
              ) : (
                "Emitir CT-e"
              )}
            </Button>
          </div>
        </div>
      }
    >
      <div data-cte-conference data-cte-fingerprint={conference?.fingerprint} className="space-y-4">
        {loading && !conference && (
          <p className="inline-flex items-center gap-2 text-[12px] text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" /> Montando o CT-e...
          </p>
        )}
        {loadError && (
          <p className="rounded-2xl border border-destructive/25 bg-destructive/10 p-3 text-[12px] text-destructive">
            Não foi possível montar o CT-e: {loadError}
          </p>
        )}
        {conference && (
          <>
            <EnvironmentBanner environment={conference.environment} />

            {previous && (previous.lastErrorMessage || previous.errors.length > 0) && (
              <div
                data-cte-previous-error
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
                  <p>{previous.lastErrorMessage}</p>
                )}
              </div>
            )}

            {conference.pendencias.length > 0 && (
              <div className="space-y-2 rounded-2xl border border-warning/35 bg-warning/10 p-3">
                <p className="flex items-center gap-2 text-[12.5px] font-bold text-foreground">
                  <AlertTriangle className="size-4 text-warning" /> Resolva antes de emitir
                </p>
                <ul className="space-y-1.5">
                  {conference.pendencias.map((item) => (
                    <li
                      key={item.id}
                      data-cte-pendencia={item.id}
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
                          data-cte-fill={item.field}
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
                    <li key={item.id} data-cte-aviso={item.id}>
                      {item.label}: {item.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {changed.length > 0 && (
              <p
                data-cte-changed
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
                    data-cte-section={section}
                    className="space-y-2 rounded-2xl border border-border bg-surface-2/45 p-3"
                  >
                    <h4 className="text-[12.5px] font-bold text-foreground">
                      {CTE_SECTION_LABEL[section]}
                    </h4>
                    {[...groups.entries()].map(([group, fields]) => (
                      <div key={group} className="space-y-1">
                        <p className="label-tiny">{draftGroupLabel("cte", group)}</p>
                        <dl className="divide-y divide-border/60">
                          {fields.map((field) => (
                            <div
                              key={field.key}
                              data-cte-field={field.key}
                              className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2 py-1.5"
                            >
                              <dt className="text-[11.5px] text-muted-foreground">{field.label}</dt>
                              <dd className="min-w-0 space-y-0.5">
                                <p className="break-words text-[12px] font-semibold text-foreground">
                                  {field.value || "-"}
                                </p>
                                <p className="flex flex-wrap items-center gap-1.5">
                                  <Badge
                                    data-cte-origin={field.origin}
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
                htmlFor="cte-confirm-production"
                className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-border p-3 text-[12px] font-semibold"
              >
                <Checkbox
                  id="cte-confirm-production"
                  data-cte-confirm-production
                  checked={confirmed}
                  onCheckedChange={(value) => setConfirmed(value === true)}
                  className="mt-0.5"
                />
                Conferi os dados e quero emitir o CT-e com valor fiscal.
              </Label>
            )}

            {sendError && (
              <p
                data-cte-send-error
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

/** Cancelamento (demanda 18): justificativa de 15 a 255 caracteres e confirmacao do definitivo. */
export function CteCancelDialog({
  doc,
  onOpenChange,
  onDone,
}: {
  doc: CteDocument | null;
  onOpenChange: (open: boolean) => void;
  onDone: (result: { status: string; refused: boolean; message: string | null }) => void;
}) {
  const [reason, setReason] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const length = normalizeCancelReason(reason).length;
  const problem = cancelReasonProblem(reason);

  useEffect(() => {
    setReason("");
    setAcknowledged(false);
    setError(null);
  }, [doc?.id]);

  async function submit() {
    if (!doc || problem || !acknowledged) return;
    setSaving(true);
    setError(null);
    const result = await cancelSmartflowCte({ documentId: doc.id, reason });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    onDone(result.value);
    onOpenChange(false);
  }

  return (
    <Modal
      open={!!doc}
      onOpenChange={(value) => !saving && onOpenChange(value)}
      title={`Cancelar ${cteName(doc)}`}
      description="O cancelamento vai para a SEFAZ e não pode ser desfeito."
      size="md"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Voltar
          </Button>
          <Button
            variant="destructive"
            data-cte-confirm="cancel"
            onClick={() => void submit()}
            disabled={saving || !!problem || !acknowledged}
          >
            {saving ? "Cancelando..." : "Cancelar CT-e"}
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
        <div className="space-y-2">
          <Label htmlFor="cte-cancel-reason" className="text-[12px]">
            Justificativa
          </Label>
          <Textarea
            id="cte-cancel-reason"
            data-cte-cancel-reason
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Ex.: frete cancelado pelo cliente antes do carregamento"
            rows={3}
            maxLength={CTE_CANCEL_REASON_MAX + 50}
            aria-invalid={length > 0 && !!problem}
          />
          <p
            className={cn(
              "text-[11px]",
              length > 0 && problem ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {length}/{CTE_CANCEL_REASON_MAX} · mínimo de {CTE_CANCEL_REASON_MIN} caracteres. A
            justificativa vai para a SEFAZ e para o histórico.
          </p>
        </div>
        <Label
          htmlFor="cte-cancel-ack"
          className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-destructive/25 bg-destructive/5 p-3 text-[12px] font-semibold"
        >
          <Checkbox
            id="cte-cancel-ack"
            data-cte-cancel-ack
            checked={acknowledged}
            onCheckedChange={(value) => setAcknowledged(value === true)}
            className="mt-0.5"
          />
          Entendo que o cancelamento é definitivo. Se o frete continuar, será preciso emitir um novo
          CT-e.
        </Label>
        {error && (
          <p
            data-cte-dialog-error
            className="rounded-2xl border border-destructive/25 bg-destructive/10 p-3 text-[12px] text-destructive"
          >
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

const CORRECTION_GROUPS = [...new Set(CTE_CORRECTION_FIELDS.map((field) => field.group))];

/** Carta de correcao (demanda 19): so os campos que a SEFAZ aceita corrigir, um por vez. */
export function CteCorrectionDialog({
  doc,
  corrections,
  onOpenChange,
  onDone,
}: {
  doc: CteDocument | null;
  corrections: CteCorrection[];
  onOpenChange: (open: boolean) => void;
  onDone: (result: { status: string; sequence: number | null; message: string | null }) => void;
}) {
  const [field, setField] = useState("");
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const spec = field ? correctionField(field) : null;
  const authorized = corrections.filter(
    (item) => item.documentId === doc?.id && item.status === "autorizada",
  ).length;
  const current = spec ? sentValue(doc?.sentPayload, spec.field) : null;
  const check = spec && value.trim() ? checkCorrection(spec.field, value) : null;

  useEffect(() => {
    setField("");
    setValue("");
    setError(null);
  }, [doc?.id]);

  async function submit() {
    if (!doc || !spec || !check?.ok) return;
    setSaving(true);
    setError(null);
    const result = await correctSmartflowCte({ documentId: doc.id, field: spec.field, value });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    if (result.value.status === "rejeitada") {
      setError(result.value.message ?? "A SEFAZ recusou a carta de correção.");
      onDone(result.value);
      return;
    }
    onDone(result.value);
    onOpenChange(false);
  }

  return (
    <Modal
      open={!!doc}
      onOpenChange={(value) => !saving && onOpenChange(value)}
      title={`Carta de correção · ${cteName(doc)}`}
      description="Corrige um dado do CT-e autorizado sem cancelar. Cada carta vale para um campo."
      size="md"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Fechar
          </Button>
          <Button
            data-cte-confirm="correction"
            onClick={() => void submit()}
            disabled={saving || !check?.ok || authorized >= CTE_CORRECTION_LIMIT}
          >
            {saving ? "Enviando..." : "Enviar carta de correção"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-[11.5px] text-muted-foreground" data-cte-correction-count>
          {authorized} de {CTE_CORRECTION_LIMIT} cartas autorizadas neste CT-e.
        </p>
        <div className="space-y-2">
          <Label htmlFor="cte-correction-field" className="text-[12px]">
            Campo
          </Label>
          <Select
            value={field || undefined}
            onValueChange={(next) => {
              setField(next);
              setValue("");
              setError(null);
            }}
          >
            <SelectTrigger id="cte-correction-field" data-cte-correction-field>
              <SelectValue placeholder="Escolha o campo" />
            </SelectTrigger>
            <SelectContent>
              {CORRECTION_GROUPS.map((group) => (
                <SelectGroup key={group}>
                  <SelectLabel>{group}</SelectLabel>
                  {CTE_CORRECTION_FIELDS.filter((item) => item.group === group).map((item) => (
                    <SelectItem key={item.field} value={item.field}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
        </div>
        {spec && (
          <div className="space-y-2">
            <p className="text-[11.5px] text-muted-foreground" data-cte-correction-current>
              No CT-e: <strong className="text-foreground">{current ?? "vazio"}</strong>
            </p>
            <Label htmlFor="cte-correction-value" className="text-[12px]">
              Valor correto
            </Label>
            {spec.kind === "text" && spec.max > 60 ? (
              <Textarea
                id="cte-correction-value"
                data-cte-correction-value
                value={value}
                onChange={(event) => setValue(event.target.value)}
                rows={3}
                maxLength={spec.max}
              />
            ) : (
              <Input
                id="cte-correction-value"
                data-cte-correction-value
                value={value}
                onChange={(event) => setValue(event.target.value)}
                inputMode={spec.kind === "text" ? "text" : "numeric"}
                maxLength={spec.kind === "text" ? spec.max : spec.max + 6}
              />
            )}
            {check && !check.ok && (
              <p className="text-[11px] text-destructive" data-cte-correction-problem>
                {check.problem}
              </p>
            )}
          </div>
        )}
        <div className="space-y-1 rounded-2xl border border-border bg-muted/40 p-3 text-[11.5px] leading-relaxed text-muted-foreground">
          <p className="flex items-center gap-1.5 font-semibold text-foreground">
            <ShieldCheck className="size-3.5" /> Não se corrige por carta de correção
          </p>
          <ul className="list-disc space-y-0.5 pl-4">
            {CTE_CORRECTION_BLOCKED.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <p>Para esses dados, cancele e emita um novo CT-e.</p>
        </div>
        {error && (
          <p
            data-cte-dialog-error
            className="rounded-2xl border border-destructive/25 bg-destructive/10 p-3 text-[12px] text-destructive"
          >
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
