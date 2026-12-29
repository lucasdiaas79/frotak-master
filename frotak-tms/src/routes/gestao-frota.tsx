import { createFileRoute } from "@tanstack/react-router";
import { GestaoFrotaPage } from "@/modules/fleet-core/ui/pages/GestaoFrotaPage";
import { parseFleetSegment } from "@/modules/smartflow-docs/domain/fleetType";
import type { FleetSegment } from "@/modules/smartflow-docs/domain/fleetType";

export type GestaoFrotaSearch = {
  /** Segmento do Kanban com o SmartFlow ligado: frota própria ou terceiros. */
  frota?: FleetSegment;
};

export const Route = createFileRoute("/gestao-frota")({
  head: () => ({
    meta: [
      { title: "Central de Fretes - FrotaK" },
      {
        name: "description",
        content: "Pipeline operacional de fretes por etapa da rota.",
      },
    ],
  }),
  validateSearch: (search: Record<string, unknown>): GestaoFrotaSearch => ({
    frota: parseFleetSegment(search.frota) ?? undefined,
  }),
  component: GestaoFrotaPage,
});
