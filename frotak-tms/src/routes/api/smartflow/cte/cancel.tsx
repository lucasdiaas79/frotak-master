import { createFileRoute } from "@tanstack/react-router";
import { handleCteCancel } from "@/modules/smartflow-docs/api/cteRoutes";

export const Route = createFileRoute("/api/smartflow/cte/cancel")({
  server: {
    handlers: {
      POST: ({ request }) => handleCteCancel(request),
    },
  },
});
