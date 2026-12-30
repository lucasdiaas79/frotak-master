import { createFileRoute } from "@tanstack/react-router";
import { handleCiotClose } from "@/modules/smartflow-docs/api/ciotRoutes";

export const Route = createFileRoute("/api/smartflow/ciot/close")({
  server: {
    handlers: {
      POST: ({ request }) => handleCiotClose(request),
    },
  },
});
