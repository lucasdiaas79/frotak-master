import { Route } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { getSmartflowTripSequence } from "@/modules/smartflow-docs/container";
import { tripSequenceView, type TripSequence } from "@/modules/smartflow-docs/domain/tripSequence";
import { DOC_TONE_CLASS, DOC_TONE_DOT } from "@/modules/smartflow-docs/ui/tone";
import { useSmartflowLive } from "@/modules/smartflow-docs/ui/useSmartflowLive";

/** Trechos do tiro longo (demanda 42): em que trecho o frete está e os documentos de cada um. */
export function SmartflowTripSequenceSection({
  freightId,
  tenantId,
}: {
  freightId: string;
  tenantId: string;
}) {
  const live = useSmartflowLive<TripSequence>(freightId, tenantId, true, getSmartflowTripSequence);
  const sequence = live.data;
  // Sem a sequência (falha ou frete sem tiro longo) o painel segue com o frete atual.
  const view = tripSequenceView(sequence);
  if (!view) return null;

  return (
    <div data-smartflow-trip-sequence={sequence?.total ?? 0} className="space-y-2">
      <div className="flex items-center gap-2">
        <Route className="size-4 text-primary" />
        <h3 data-trip-sequence-title className="text-[13px] font-bold text-foreground">
          {view.title}
        </h3>
      </div>
      <p className="text-[11.5px] text-muted-foreground">{view.hint}</p>
      <ol className="grid gap-2 lg:grid-cols-2" aria-label="Trechos do tiro longo">
        {view.segments.map((segment) => (
          <li
            key={segment.freightId}
            data-trip-segment={segment.position}
            data-trip-segment-current={segment.current ? "sim" : undefined}
            data-trip-segment-lifecycle={segment.lifecycle}
            data-trip-segment-legacy={segment.legacy ? "sim" : undefined}
            className={cn(
              "min-w-0 rounded-2xl border bg-surface-2/45 p-3",
              segment.current ? "border-primary/40" : "border-border",
            )}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[12px] font-bold text-foreground">
                <span className={cn("size-2 rounded-full", DOC_TONE_DOT[segment.tone])} />
                {segment.title}
              </span>
              <span className="flex flex-wrap items-center gap-1">
                {segment.legacy && (
                  <Badge className={cn("px-2 py-0.5 text-[9px]", DOC_TONE_CLASS.muted)}>
                    Fluxo antigo
                  </Badge>
                )}
                {segment.release && (
                  <Badge
                    className={cn(
                      "px-2 py-0.5 text-[9px]",
                      DOC_TONE_CLASS[segment.release === "Viagem liberada" ? "success" : "warning"],
                    )}
                  >
                    {segment.release}
                  </Badge>
                )}
                <Badge className={cn("px-2 py-0.5 text-[9px]", DOC_TONE_CLASS[segment.tone])}>
                  {segment.status}
                </Badge>
              </span>
            </div>
            <p className="mt-1.5 text-[11.5px] leading-relaxed text-foreground">{segment.route}</p>
            {segment.product && (
              <p className="text-[11px] text-muted-foreground">{segment.product}</p>
            )}
            {segment.documents.length > 0 ? (
              <ul className="mt-2 flex flex-wrap gap-1">
                {segment.documents.map((document) => (
                  <li
                    key={document.id}
                    data-trip-document={document.docType}
                    className={cn(
                      "rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                      DOC_TONE_CLASS[document.tone],
                    )}
                  >
                    {document.label}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-[11px] text-muted-foreground">Sem documentos ainda.</p>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
