import { createFileRoute } from "@tanstack/react-router";
import { handleMdfeEmit } from "@/modules/smartflow-docs/api/mdfeRoutes";

export const Route = createFileRoute("/api/smartflow/mdfe/emit")({
  server: {
    handlers: {
      POST: ({ request }) => handleMdfeEmit(request),
    },
  },
});
