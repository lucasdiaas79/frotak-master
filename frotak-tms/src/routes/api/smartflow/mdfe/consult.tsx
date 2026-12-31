import { createFileRoute } from "@tanstack/react-router";
import { handleMdfeConsult } from "@/modules/smartflow-docs/api/mdfeRoutes";

export const Route = createFileRoute("/api/smartflow/mdfe/consult")({
  server: {
    handlers: {
      POST: ({ request }) => handleMdfeConsult(request),
    },
  },
});
