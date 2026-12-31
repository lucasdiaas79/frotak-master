import { createFileRoute } from "@tanstack/react-router";
import { handleMdfeClose } from "@/modules/smartflow-docs/api/mdfeRoutes";

export const Route = createFileRoute("/api/smartflow/mdfe/close")({
  server: {
    handlers: {
      POST: ({ request }) => handleMdfeClose(request),
    },
  },
});
