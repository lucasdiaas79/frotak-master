import { createFileRoute } from "@tanstack/react-router";
import { handleCteConsult } from "@/modules/smartflow-docs/api/cteRoutes";

export const Route = createFileRoute("/api/smartflow/cte/consult")({
  server: {
    handlers: {
      POST: ({ request }) => handleCteConsult(request),
    },
  },
});
