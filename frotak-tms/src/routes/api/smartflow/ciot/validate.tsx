import { createFileRoute } from "@tanstack/react-router";
import { handleCiotValidate } from "@/modules/smartflow-docs/api/ciotRoutes";

export const Route = createFileRoute("/api/smartflow/ciot/validate")({
  server: {
    handlers: {
      POST: ({ request }) => handleCiotValidate(request),
    },
  },
});
