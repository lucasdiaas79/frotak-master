import { createFileRoute } from "@tanstack/react-router";
import { handleCiotCancel } from "@/modules/smartflow-docs/api/ciotRoutes";

export const Route = createFileRoute("/api/smartflow/ciot/cancel")({
  server: {
    handlers: {
      POST: ({ request }) => handleCiotCancel(request),
    },
  },
});
