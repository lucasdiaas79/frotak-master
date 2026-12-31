import { createFileRoute } from "@tanstack/react-router";
import { handleMdfeCancel } from "@/modules/smartflow-docs/api/mdfeRoutes";

export const Route = createFileRoute("/api/smartflow/mdfe/cancel")({
  server: {
    handlers: {
      POST: ({ request }) => handleMdfeCancel(request),
    },
  },
});
