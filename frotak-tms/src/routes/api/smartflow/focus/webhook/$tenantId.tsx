import { createFileRoute } from "@tanstack/react-router";
import { handleFocusWebhook } from "@/modules/smartflow-docs/api/cteRoutes";

// Aviso da Focus NF (14, D9). Sem login: vale o segredo do cliente no cabecalho X-Frotak-Focus-Token.

export const Route = createFileRoute("/api/smartflow/focus/webhook/$tenantId")({
  server: {
    handlers: {
      POST: ({ params, request }) => handleFocusWebhook(request, params.tenantId),
    },
  },
});
