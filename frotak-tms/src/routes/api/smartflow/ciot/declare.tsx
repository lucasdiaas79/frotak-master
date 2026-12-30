import { createFileRoute } from "@tanstack/react-router";
import { handleCiotDeclare } from "@/modules/smartflow-docs/api/ciotRoutes";

export const Route = createFileRoute("/api/smartflow/ciot/declare")({
  server: {
    handlers: {
      POST: ({ request }) => handleCiotDeclare(request),
    },
  },
});
