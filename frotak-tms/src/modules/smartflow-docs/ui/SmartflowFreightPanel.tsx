import { useState } from "react";
import { History, Info, Lock, ShieldAlert } from "lucide-react";
import { FrotakSection } from "@/components/frotak/FrotakPage";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { canSmartflow, type SmartflowAccess } from "@/modules/smartflow-docs/domain/access";
import {
  PROVIDER_LABEL,
  currentDocumentOf,
  documentAttempts,
  formatAccessKey,
  issuedAtLabel,
} from "@/modules/smartflow-docs/domain/documents";
import { describeDocEvent } from "@/modules/smartflow-docs/domain/events";
import {
  FLEET_TYPE_LABEL,
  FLEET_TYPE_LOCK_HINT,
  fleetTypeSourceLabel,
} from "@/modules/smartflow-docs/domain/fleetType";
import { docPanelView, type DocStreamView } from "@/modules/smartflow-docs/domain/microstatus";
import {
  eventDocumentLabel,
  eventIntegration,
  eventStatusChange,
  filterDocEvents,
  parseTimelineFilter,
  timelineFilters,
  type TimelineFilter,
} from "@/modules/smartflow-docs/domain/timeline";
import type {
  DocEvent,
  FiscalDocument,
  FreightSmartflowState,
} from "@/modules/smartflow-docs/domain/types";
import { DocStatusBadge, WaitingLoadingBadge } from "@/modules/smartflow-docs/ui/DocStatusBadge";
import { ReadinessChecklist } from "@/modules/smartflow-docs/ui/ReadinessChecklist";
import { ReclassifyFleetDialog } from "@/modules/smartflow-docs/ui/ReclassifyFleetDialog";
import { SmartflowCiotSection } from "@/modules/smartflow-docs/ui/SmartflowCiotSection";
import { SmartflowCteSection } from "@/modules/smartflow-docs/ui/SmartflowCteSection";
import {
  SmartflowDraftSection,
  type DraftFocusRequest,
} from "@/modules/smartflow-docs/ui/SmartflowDraftSection";
import { SmartflowMdfeSection } from "@/modules/smartflow-docs/ui/SmartflowMdfeSection";
import { SmartflowNfeSection } from "@/modules/smartflow-docs/ui/SmartflowNfeSection";
import { SmartflowReleaseSection } from "@/modules/smartflow-docs/ui/SmartflowReleaseSection";
import { SmartflowTripSequenceSection } from "@/modules/smartflow-docs/ui/SmartflowTripSequenceSection";
import { DOC_TONE_CLASS, DOC_TONE_DOT } from "@/modules/smartflow-docs/ui/tone";
import {
  useSmartflowFreight,
  type SmartflowFreightDetail,
} from "@/modules/smartflow-docs/ui/useSmartflowFreight";

const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "medium" });

function formatDateTime(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : dateTime.format(date);
}

/**
 * Documentação do frete no detalhe da Central de Fretes (demandas 03, 04 e 43): microstatus, tipo
 * de frota, a situação de cada documento e o histórico. Só aparece com o módulo ligado.
 */
export function SmartflowFreightPanel({
  freightId,
  freightCode,
  state,
  access,
  documentationStarted = true,
  onChanged,
}: {
  freightId: string;
  freightCode: string;
  state: FreightSmartflowState | undefined;
  access: SmartflowAccess | null;
  /** O frete ja chegou a coluna Documentacao; antes disso o painel mostra a espera (D27). */
  documentationStarted?: boolean;
  /** Depois de reclassificar: o tempo real ja traz a mudanca, isto e so a garantia. */
  onChanged?: () => void;
}) {
  const canRead = canSmartflow(access, "smartflow.documents.read");
  const canReclassify = canSmartflow(access, "smartflow.freights.reclassify");
  const canPrepare = canSmartflow(access, "smartflow.documents.prepare");
  const detail = useSmartflowFreight(freightId, canRead);
  const [reclassifyOpen, setReclassifyOpen] = useState(false);
  const [draftFocus, setDraftFocus] = useState<DraftFocusRequest | null>(null);

  if (!state) {
    return (
      <FrotakSection
        title="Documentação SmartFlow"
        description="O SmartFlow ainda não acompanha este frete. Ele entra assim que o frete é criado ou atualizado."
      >
        <p className="text-[12px] text-muted-foreground">
          Sem dados documentais para {freightCode}.
        </p>
      </FrotakSection>
    );
  }

  if (state.legacyFlow) {
    // Em andamento quando o SmartFlow foi ligado (D83): o frete termina como antes.
    const since = formatDateTime(state.legacyFlowAt);
    return (
      <FrotakSection
        title="Documentação SmartFlow"
        description="Este frete segue o fluxo antigo."
        actions={
          <Badge className={cn("px-2 py-0.5 text-[10px]", DOC_TONE_CLASS.muted)}>
            Fluxo antigo
          </Badge>
        }
        contentClassName="space-y-4"
      >
        <div
          data-smartflow-legacy
          className="flex items-start gap-2.5 rounded-2xl border border-border bg-surface-2/45 p-3"
        >
          <Info className="mt-0.5 size-4 shrink-0 text-primary" />
          <div className="space-y-1 text-[12px] leading-relaxed">
            <p className="font-bold text-foreground">
              Frete em andamento quando o SmartFlow foi ligado{since ? ` (${since})` : ""}.
            </p>
            <p className="text-muted-foreground">
              Ele termina no fluxo antigo: NF-e, CT-e, CIOT e MDF-e seguem como antes, pelos anexos
              do frete, e a saída para a Descarga não depende do SmartFlow. Os próximos fretes já
              entram no SmartFlow.
            </p>
          </div>
        </div>
        {canRead && access?.tenantId && (
          // No tiro longo, os trechos que ainda nao comecaram ja entram no SmartFlow (D83).
          <SmartflowTripSequenceSection freightId={freightId} tenantId={access.tenantId} />
        )}
        <TimelineBlock canRead={canRead} detail={detail} />
      </FrotakSection>
    );
  }

  const view = docPanelView(state.docStatus, state.docSummary, documentationStarted);

  return (
    <FrotakSection
      title="Documentação SmartFlow"
      description={view.hint}
      actions={
        view.status ? (
          <DocStatusBadge code={view.status.code} className="text-[10px]" />
        ) : (
          <WaitingLoadingBadge className="text-[10px]" />
        )
      }
      contentClassName="space-y-4"
    >
      <div
        data-smartflow-fleet={state.fleetType}
        className="flex flex-col gap-3 rounded-2xl border border-border bg-surface-2/45 p-3 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="min-w-0">
          <p className="label-tiny">Tipo de frota</p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <strong className="text-[14px] font-bold text-foreground">
              {FLEET_TYPE_LABEL[state.fleetType]}
            </strong>
            <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
              {state.fleetTypeLocked && <Lock className="size-3" />}
              {fleetTypeSourceLabel(state.fleetTypeSource, state.fleetTypeLocked)}
            </span>
          </div>
          {state.fleetTypeSource === "manual" && state.fleetTypeReason && (
            <p className="mt-1 text-[11.5px] text-muted-foreground">
              Motivo: {state.fleetTypeReason}
            </p>
          )}
          {state.fleetTypeSource === "auto" && state.fleetTypeLocked && (
            <p data-smartflow-fleet-lock className="mt-1 text-[11.5px] text-muted-foreground">
              {FLEET_TYPE_LOCK_HINT}
            </p>
          )}
        </div>
        {canReclassify && (
          <Button
            variant="outline"
            size="sm"
            className="self-start sm:self-auto"
            onClick={() => setReclassifyOpen(true)}
          >
            Reclassificar
          </Button>
        )}
      </div>

      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
        {view.streams.map((stream) => (
          <StreamCard
            key={stream.stream}
            stream={stream}
            state={state}
            documents={detail.documents}
            canRead={canRead}
          />
        ))}
      </div>

      {canRead && access?.tenantId && (
        <SmartflowTripSequenceSection freightId={freightId} tenantId={access.tenantId} />
      )}

      {canRead && access?.tenantId && (
        // A NF-e pode chegar antes da coluna Documentacao: anexar ja inicia a documentacao (D27).
        <SmartflowNfeSection
          freightId={freightId}
          tenantId={access.tenantId}
          canPrepare={canPrepare}
        />
      )}

      {canRead && documentationStarted && access?.tenantId && (
        <ReadinessChecklist
          freightId={freightId}
          tenantId={access.tenantId}
          canPrepare={canPrepare}
        />
      )}

      {canRead && documentationStarted && access?.tenantId && (
        <SmartflowCteSection
          freightId={freightId}
          tenantId={access.tenantId}
          access={access}
          onFill={(field) =>
            setDraftFocus((current) => ({
              docType: "cte",
              field,
              nonce: (current?.nonce ?? 0) + 1,
            }))
          }
        />
      )}

      {canRead && documentationStarted && access?.tenantId && (
        <SmartflowCiotSection
          freightId={freightId}
          tenantId={access.tenantId}
          access={access}
          onFill={(field) =>
            setDraftFocus((current) => ({
              docType: "ciot",
              field,
              nonce: (current?.nonce ?? 0) + 1,
            }))
          }
        />
      )}

      {canRead && documentationStarted && access?.tenantId && (
        <SmartflowMdfeSection
          freightId={freightId}
          tenantId={access.tenantId}
          access={access}
          onFill={(field) =>
            setDraftFocus((current) => ({
              docType: "mdfe",
              field,
              nonce: (current?.nonce ?? 0) + 1,
            }))
          }
        />
      )}

      {canRead && documentationStarted && access?.tenantId && (
        <SmartflowReleaseSection freightId={freightId} tenantId={access.tenantId} />
      )}

      {canRead && documentationStarted && access?.tenantId && (
        <SmartflowDraftSection
          freightId={freightId}
          tenantId={access.tenantId}
          canPrepare={canPrepare}
          focusRequest={draftFocus}
        />
      )}

      <TimelineBlock canRead={canRead} detail={detail} />

      {canReclassify && (
        <ReclassifyFleetDialog
          open={reclassifyOpen}
          onOpenChange={setReclassifyOpen}
          freightId={freightId}
          freightCode={freightCode}
          current={state.fleetType}
          locked={state.fleetTypeLocked}
          onDone={() => onChanged?.()}
        />
      )}
    </FrotakSection>
  );
}

function StreamCard({
  stream,
  state,
  documents,
  canRead,
}: {
  stream: DocStreamView;
  state: FreightSmartflowState;
  documents: FiscalDocument[];
  canRead: boolean;
}) {
  const document =
    stream.stream === "motorista" ? null : currentDocumentOf(documents, stream.stream);
  const attempts = stream.stream === "motorista" ? 0 : documentAttempts(documents, stream.stream);
  const lines: string[] = [];

  if (stream.stream === "motorista") {
    const confirmed = formatDateTime(state.driverConfirmedAt);
    const sent = formatDateTime(state.driverPackageSentAt);
    if (confirmed) lines.push(`Confirmado em ${confirmed}`);
    else if (sent) lines.push(`Pacote enviado em ${sent}`);
  } else if (document) {
    // Demanda 04: identificadores, datas, arquivos, fornecedor e referencia interna no detalhe.
    if (document.number) {
      lines.push(`Nº ${document.number}${document.series ? ` · série ${document.series}` : ""}`);
    }
    if (document.ciotCode) lines.push(`CIOT ${document.ciotCode}`);
    if (document.protocol) lines.push(`Protocolo ${document.protocol}`);
    const issued = formatDateTime(document.issuedAt);
    const issuedLabel = issuedAtLabel(document.docType, document.status);
    if (issued && issuedLabel) lines.push(`${issuedLabel} ${issued}`);
    const authorized = formatDateTime(document.authorizedAt);
    if (authorized)
      lines.push(`${stream.stream === "ciot" ? "Gerado" : "Autorizado"} em ${authorized}`);
    const closed = formatDateTime(document.closedAt);
    if (closed) lines.push(`Encerrado em ${closed}`);
    const cancelled = formatDateTime(document.cancelledAt);
    if (cancelled) lines.push(`Cancelado em ${cancelled}`);
    if (document.fileName) lines.push(document.fileName);
    if (document.hasXml || document.hasPdf) {
      lines.push(
        document.hasXml && document.hasPdf
          ? "XML e PDF guardados"
          : document.hasXml
            ? "XML guardado"
            : "PDF guardado",
      );
    }
    lines.push(
      [
        PROVIDER_LABEL[document.provider],
        document.environment === "homologacao" ? "homologação" : null,
      ]
        .filter(Boolean)
        .join(" · "),
    );
    if (attempts > 1) lines.push(`${attempts} tentativas`);
    lines.push(`Ref. ${document.reference}`);
  }

  const key = document ? formatAccessKey(document.accessKey) : null;
  const error =
    document && (stream.tone === "danger" || document.lastErrorMessage)
      ? document.lastErrorMessage
      : null;

  return (
    <div
      data-smartflow-stream-card={stream.stream}
      className={cn(
        "min-w-0 rounded-2xl border bg-surface-2/45 p-3",
        stream.current ? "border-primary/35" : "border-border",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[12px] font-bold text-foreground">
          <span className={cn("size-2 rounded-full", DOC_TONE_DOT[stream.tone])} />
          {stream.label}
        </span>
        <Badge className={cn("px-2 py-0.5 text-[9px]", DOC_TONE_CLASS[stream.tone])}>
          {stream.statusLabel}
        </Badge>
      </div>
      {canRead && (lines.length > 0 || key || error) && (
        <div className="mt-2 space-y-0.5 text-[11px] leading-relaxed text-muted-foreground">
          {lines.map((line) => (
            <p key={line} className="truncate" title={line}>
              {line}
            </p>
          ))}
          {key && (
            <p
              className="break-words font-mono text-[10px]"
              title={document?.accessKey ?? undefined}
            >
              {key}
            </p>
          )}
          {error && (
            <p className="rounded-xl border border-destructive/25 bg-destructive/10 px-2 py-1 text-destructive">
              {document?.lastErrorCode ? `${document.lastErrorCode}: ` : ""}
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function TimelineBlock({ canRead, detail }: { canRead: boolean; detail: SmartflowFreightDetail }) {
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <History className="size-4 text-primary" />
        <h3 className="text-[13px] font-bold text-foreground">Histórico documental</h3>
      </div>
      {canRead ? (
        <DocTimeline
          events={detail.events}
          documents={detail.documents}
          loading={detail.loading}
          error={detail.error}
        />
      ) : (
        <div className="flex items-start gap-2.5 rounded-2xl border border-border bg-muted/40 p-3">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <p className="text-[12px] text-muted-foreground">
            Seu perfil não tem acesso aos documentos e ao histórico documental deste frete.
          </p>
        </div>
      )}
    </div>
  );
}

function DocTimeline({
  events,
  documents,
  loading,
  error,
}: {
  events: DocEvent[];
  documents: FiscalDocument[];
  loading: boolean;
  error: string | null;
}) {
  const [filter, setFilter] = useState<TimelineFilter>("todos");
  const filters = timelineFilters(events);
  // O filtro escolhido pode sumir (frete trocado): volta para todos.
  const active = filters.some((option) => option.id === filter) ? filter : "todos";
  const shown = filterDocEvents(events, active);

  if (loading && events.length === 0) {
    return <p className="text-[12px] text-muted-foreground">Carregando o histórico...</p>;
  }
  if (error) {
    return (
      <p className="rounded-2xl border border-destructive/25 bg-destructive/10 p-3 text-[12px] text-destructive">
        Não foi possível carregar o histórico: {error}
      </p>
    );
  }
  if (events.length === 0) {
    return <p className="text-[12px] text-muted-foreground">Nenhum evento documental ainda.</p>;
  }
  return (
    <div className="space-y-2">
      {filters.length > 2 && (
        // Filtro por documento (D80): com um tipo só, "Todos" já é o filtro.
        <div className="-mx-1 overflow-x-auto px-1 pb-0.5">
          <Tabs
            value={active}
            onValueChange={(next) => {
              const parsed = parseTimelineFilter(next);
              if (parsed) setFilter(parsed);
            }}
          >
            <TabsList aria-label="Filtrar o histórico por documento">
              {filters.map((option) => (
                <TabsTrigger
                  key={option.id}
                  value={option.id}
                  data-timeline-filter={option.id}
                  className="gap-1.5 text-[12px]"
                >
                  {option.label}
                  <span className="rounded-full bg-muted px-1.5 text-[10px] font-medium tabular-nums text-muted-foreground">
                    {option.count}
                  </span>
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
      )}
      <ol
        className="max-h-[420px] space-y-1.5 overflow-y-auto pr-1"
        aria-label="Histórico documental"
        data-timeline-shown={shown.length}
      >
        {shown.map((event) => {
          const view = describeDocEvent(event);
          const documentLabel = eventDocumentLabel(event, documents);
          const change = eventStatusChange(event);
          const integration = eventIntegration(event);
          return (
            <li
              key={event.id}
              data-smartflow-event={event.eventType}
              className="flex gap-3 rounded-2xl border border-border bg-surface-2/45 px-3 py-2.5"
            >
              <span
                className={cn("mt-1.5 size-2 shrink-0 rounded-full", DOC_TONE_DOT[view.tone])}
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                  <span className="text-[12.5px] font-bold text-foreground">{view.title}</span>
                  <time
                    dateTime={event.occurredAt}
                    className="font-sans text-[11px] tabular-nums text-muted-foreground"
                  >
                    {formatDateTime(event.occurredAt)}
                  </time>
                </div>
                {(documentLabel || change || integration) && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {documentLabel && (
                      <span
                        data-event-document
                        className="rounded-full border border-border bg-background/70 px-2 py-0.5 text-[10px] font-semibold text-foreground"
                      >
                        {documentLabel}
                      </span>
                    )}
                    {change && (
                      <span
                        data-event-change
                        className={cn(
                          "rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                          DOC_TONE_CLASS[view.tone],
                        )}
                      >
                        {change}
                      </span>
                    )}
                    {integration && (
                      <span
                        data-event-integration
                        className="rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[10px] font-semibold text-muted-foreground"
                      >
                        {integration}
                      </span>
                    )}
                  </div>
                )}
                {view.description && (
                  <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted-foreground">
                    {view.description}
                  </p>
                )}
                <p className="mt-0.5 text-[10.5px] font-semibold text-muted-foreground/80">
                  {view.actor}
                  {event.correlationId && (
                    <span
                      data-event-correlation={event.correlationId}
                      title={`Correlação ${event.correlationId}`}
                      className="ml-2 font-mono font-normal text-muted-foreground/70"
                    >
                      corr. {event.correlationId.slice(0, 8)}
                    </span>
                  )}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
