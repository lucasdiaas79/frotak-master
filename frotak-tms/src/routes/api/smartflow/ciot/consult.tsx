import { createFileRoute } from "@tanstack/react-router";
import { handleCiotConsult } from "@/modules/smartflow-docs/api/ciotRoutes";

export const Route = createFileRoute("/api/smartflow/ciot/consult")({
  server: {
    handlers: {
      POST: ({ request }) => handleCiotConsult(request),
    },
  },
});
