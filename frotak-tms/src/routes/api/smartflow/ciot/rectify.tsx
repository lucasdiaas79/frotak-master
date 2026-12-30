import { createFileRoute } from "@tanstack/react-router";
import { handleCiotRectify } from "@/modules/smartflow-docs/api/ciotRoutes";

export const Route = createFileRoute("/api/smartflow/ciot/rectify")({
  server: {
    handlers: {
      POST: ({ request }) => handleCiotRectify(request),
    },
  },
});
