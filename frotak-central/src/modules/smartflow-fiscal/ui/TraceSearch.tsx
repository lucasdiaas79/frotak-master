import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { StatusPill } from "@/components/kit/ui-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ErrorBlock, LoadingBlock } from "@/modules/control-panel/ui/shared";
import {
  normalizeTraceQuery,
  shortId,
  traceDocumentLabel,
  traceDocumentTone,
  TRACE_QUERY_MAX,
} from "@/modules/smartflow-fiscal/domain/operations";
import { traceSmartflowFn } from "@/modules/smartflow-fiscal/server";
import { AttemptRow } from "@/modules/smartflow-fiscal/ui/AttemptRow";
import { Notice } from "@/modules/smartflow-fiscal/ui/fiscal-ui";
import { when } from "@/modules/smartflow-fiscal/ui/use-fiscal-action";

/**
 * Busca do suporte (D81): correlação, chave de 44 dígitos, código do CIOT, referência ou placa.
 * Mostra o frete, os documentos vigentes e as chamadas à Focus NF e à ANTT.
 */
export function TraceSearch({
  tenantId,
  input,
  submitted,
  onInput,
  onSubmit,
}: {
  tenantId: string;
  input: string;
  submitted: string;
  onInput: (value: string) => void;
  onSubmit: (value: string) => void;
}) {
  const ready = normalizeTraceQuery(input) !== null;
  const search = normalizeTraceQuery(submitted);
  const query = useQuery({
    queryKey: ["clients", "smartflow-trace", tenantId, search],
    queryFn: () => traceSmartflowFn({ data: { tenantId, query: search ?? "" } }),
    enabled: search !== null,
  });

  return (
    <div className="mt-4 grid gap-3 border-t border-border/70 pt-4" data-smartflow-trace>
      <form
        className="grid gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) onSubmit(input.trim());
        }}
        data-trace-form
      >
        <Label htmlFor={`trace-${tenantId}`} className="text-xs font-semibold">
          Rastrear um documento
        </Label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            id={`trace-${tenantId}`}
            value={input}
            maxLength={TRACE_QUERY_MAX}
            placeholder="Correlação, chave de acesso, código do CIOT, referência ou placa"
            onChange={(event) => onInput(event.target.value)}
            className="rounded-xl"
            data-trace-input
          />
          <Button type="submit" variant="outline" disabled={!ready} data-trace-submit>
            <Search className="size-4" />
            Buscar
          </Button>
        </div>
      </form>

      {search === null ? null : query.isLoading ? (
        <LoadingBlock label="Buscando..." />
      ) : query.isError || !query.data ? (
        <ErrorBlock error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <div
          className="grid gap-3"
          data-trace-result
          data-trace-freights={String(query.data.freights.length)}
          data-trace-attempts={String(query.data.attempts.length)}
        >
          {query.data.freights.length === 0 && query.data.attempts.length === 0 ? (
            <Notice tone="info" data-trace-empty>
              Nada encontrado para “{query.data.query}” neste cliente.
            </Notice>
          ) : null}

          {query.data.freights.map((freight) => (
            <div
              key={freight.freightId}
              className="rounded-xl border border-border bg-background/40 p-3 text-xs"
              data-trace-freight={freight.freightId}
            >
              <p className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold">{freight.plate ?? "Sem placa"}</span>
                <span className="text-muted-foreground" title={freight.freightId}>
                  Frete <span className="font-mono">{shortId(freight.freightId)}</span>
                </span>
                {freight.lifecycle === "active" ? (
                  <StatusPill tone="info" dot>
                    Em andamento
                  </StatusPill>
                ) : freight.lifecycle ? (
                  <StatusPill tone="neutral" dot>
                    Encerrado
                  </StatusPill>
                ) : null}
                {freight.createdAt ? (
                  <span className="text-[11px] text-muted-foreground">
                    criado {when(freight.createdAt)}
                  </span>
                ) : null}
              </p>
              {freight.documents.length ? (
                <ul className="mt-2 flex flex-wrap gap-1.5">
                  {freight.documents.map((document) => (
                    <li key={document.id} data-trace-document={document.docType}>
                      <StatusPill tone={traceDocumentTone(document.status)} dot={false}>
                        {traceDocumentLabel(document)}
                      </StatusPill>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-muted-foreground">Nenhum documento do SmartFlow.</p>
              )}
            </div>
          ))}

          {query.data.attempts.length ? (
            <div className="grid gap-2">
              <p className="text-xs font-semibold">
                Chamadas aos fornecedores ({query.data.attempts.length})
              </p>
              <ul className="grid gap-2">
                {query.data.attempts.map((attempt) => (
                  <AttemptRow key={attempt.id} attempt={attempt} />
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
