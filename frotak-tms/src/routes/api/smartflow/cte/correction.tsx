import { createFileRoute } from "@tanstack/react-router";
import { handleCteCorrection } from "@/modules/smartflow-docs/api/cteRoutes";

export const Route = createFileRoute("/api/smartflow/cte/correction")({
  server: {
    handlers: {
      POST: ({ request }) => handleCteCorrection(request),
    },
  },
});
