import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import {
  DOC_WAITING_LOADING,
  docStatusInfo,
  docStreamViews,
  type DocStatusCode,
  type DocSummary,
} from "@/modules/smartflow-docs/domain/microstatus";
import { DOC_TONE_CLASS, DOC_TONE_DOT } from "@/modules/smartflow-docs/ui/tone";

const BADGE_CLASS = "max-w-full truncate px-2 py-0.5 text-[9.5px] font-bold tracking-[0.08em]";

/** Microstatus documental do frete (demanda 03). */
export function DocStatusBadge({
  code,
  className,
}: {
  code: DocStatusCode | null;
  className?: string;
}) {
  const info = docStatusInfo(code);
  if (!info) return null;
  return (
    <Badge
      data-smartflow-status={info.code}
      className={cn(
        BADGE_CLASS,
        DOC_TONE_CLASS[info.tone],
        info.tone === "danger" && "ring-1 ring-destructive/25",
        className,
      )}
    >
      {info.label}
    </Badge>
  );
}

/** Antes da coluna Documentação (D27): o frete ainda não carregou. */
export function WaitingLoadingBadge({ className }: { className?: string }) {
  return (
    <Badge
      data-smartflow-waiting="carregamento"
      className={cn(BADGE_CLASS, DOC_TONE_CLASS.muted, className)}
    >
      {DOC_WAITING_LOADING.label}
    </Badge>
  );
}

/** Frete em andamento quando o SmartFlow foi ligado (D83): segue o fluxo antigo. */
export function LegacyFlowBadge({ className }: { className?: string }) {
  return (
    <Badge
      data-smartflow-legacy-badge
      title="Em andamento quando o SmartFlow foi ligado: termina no fluxo antigo."
      className={cn(BADGE_CLASS, DOC_TONE_CLASS.muted, className)}
    >
      Fluxo antigo
    </Badge>
  );
}

/** As cinco frentes em pontos: pronta, em processamento, rejeitada ou pendente. */
export function DocStreamDots({
  summary,
  code,
  className,
}: {
  summary: DocSummary;
  code: DocStatusCode | null;
  className?: string;
}) {
  const streams = docStreamViews(summary, code);
  return (
    <ul className={cn("flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1", className)}>
      {streams.map((stream) => (
        <li
          key={stream.stream}
          title={`${stream.label}: ${stream.statusLabel}`}
          aria-label={`${stream.label}: ${stream.statusLabel}`}
          data-smartflow-stream={stream.stream}
          data-smartflow-stream-status={stream.status}
          className={cn(
            "inline-flex items-center gap-1 text-[9.5px] font-bold uppercase tracking-[0.06em]",
            stream.current ? "text-foreground" : "text-muted-foreground",
          )}
        >
          <span className={cn("size-1.5 shrink-0 rounded-full", DOC_TONE_DOT[stream.tone])} />
          {stream.stream === "motorista" ? "Mot." : stream.label}
        </li>
      ))}
    </ul>
  );
}
