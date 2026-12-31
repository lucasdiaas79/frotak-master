import { createFileRoute } from "@tanstack/react-router";
import { handleSmartflowSync } from "@/modules/smartflow-docs/api/cteRoutes";

// Trabalhos agendados do CT-e, do CIOT e do MDF-e e a varredura dos alertas (D10, D60, D63, D64,
// D81). Chamada pelo agente da VPS com o token FROTAK_PUSH_CRON_TOKEN.

export const Route = createFileRoute("/api/smartflow/sync")({
  server: {
    handlers: {
      POST: ({ request }) => handleSmartflowSync(request),
    },
  },
});
