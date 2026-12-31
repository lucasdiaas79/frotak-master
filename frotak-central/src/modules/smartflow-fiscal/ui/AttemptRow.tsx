import { Search } from "lucide-react";
import { StatusPill } from "@/components/kit/ui-kit";
import {
  formatMs,
  operationLabel,
  outcomeLabel,
  outcomeTone,
  providerName,
  shortId,
  type MonitorAttempt,
} from "@/modules/smartflow-fiscal/domain/operations";
import { when } from "@/modules/smartflow-fiscal/ui/use-fiscal-action";

/** Uma chamada ao fornecedor: o que foi, quando, quanto demorou e a correlação. */
export function AttemptRow({
  attempt,
  onTrace,
}: {
  attempt: MonitorAttempt;
  onTrace?: (value: string) => void;
}) {
  return (
    <li
      className="rounded-xl border border-border bg-background/40 p-3 text-xs"
      data-monitor-attempt={attempt.id}
      data-attempt-outcome={attempt.outcome}
    >
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill tone={outcomeTone(attempt.outcome)} dot>
          {outcomeLabel(attempt.outcome)}
        </StatusPill>
        <span className="font-medium">{operationLabel(attempt.operation, attempt.docType)}</span>
        <span className="text-muted-foreground">· {providerName(attempt.provider)}</span>
        {attempt.plate ? <span className="font-semibold">{attempt.plate}</span> : null}
      </div>
      {attempt.errorMessage || attempt.errorCode ? (
        <p className="mt-1.5 break-words">
          {attempt.errorCode ? <span className="font-mono">{attempt.errorCode}</span> : null}
          {attempt.errorCode && attempt.errorMessage ? " · " : ""}
          {attempt.errorMessage}
        </p>
      ) : null}
      <p className="mt-1 text-[11px] text-muted-foreground">
        {when(attempt.startedAt)}
        {attempt.httpStatus ? ` · HTTP ${attempt.httpStatus}` : ""}
        {attempt.latencyMs !== null ? ` · ${formatMs(attempt.latencyMs)}` : ""}
        {attempt.reference ? ` · ref. ${attempt.reference}` : ""}
      </p>
      {attempt.correlationId ? (
        <p className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
          <span title={attempt.correlationId} data-attempt-correlation={attempt.correlationId}>
            Correlação <span className="font-mono">{shortId(attempt.correlationId)}</span>
          </span>
          {onTrace ? (
            <button
              type="button"
              className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 hover:text-foreground"
              onClick={() => onTrace(attempt.correlationId ?? "")}
              data-attempt-trace={attempt.correlationId}
            >
              <Search className="size-3" />
              Rastrear
            </button>
          ) : null}
        </p>
      ) : null}
    </li>
  );
}
