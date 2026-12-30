import { createFileRoute } from "@tanstack/react-router";
import { handleCiotContingency } from "@/modules/smartflow-docs/api/ciotRoutes";

export const Route = createFileRoute("/api/smartflow/ciot/contingency")({
  server: {
    handlers: {
      POST: ({ request }) => handleCiotContingency(request),
    },
  },
});
