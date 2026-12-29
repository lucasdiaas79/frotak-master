import { createFileRoute } from "@tanstack/react-router";
import { handleCteEmit } from "@/modules/smartflow-docs/api/cteRoutes";

export const Route = createFileRoute("/api/smartflow/cte/emit")({
  server: {
    handlers: {
      POST: ({ request }) => handleCteEmit(request),
    },
  },
});
