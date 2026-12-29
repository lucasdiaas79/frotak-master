import { createFileRoute } from "@tanstack/react-router";
import { handleSmartflowSync } from "@/modules/smartflow-docs/api/cteRoutes";

// Consulta agendada do CT-e (D10). Chamada pelo agente da VPS com o token FROTAK_PUSH_CRON_TOKEN.

export const Route = createFileRoute("/api/smartflow/sync")({
  server: {
    handlers: {
      POST: ({ request }) => handleSmartflowSync(request),
    },
  },
});
