import { BellRing, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useNotificationCenter } from "@/modules/notifications/ui/NotificationCenter";

/**
 * Botao exibido no cabecalho do painel do cliente sempre que as notificacoes no Windows
 * estiverem desativadas neste navegador ("off" ou "blocked"). Some sozinho quando ativadas.
 */
export function WindowsPushButton() {
  const { windowsPushState, windowsPushBusy, enableWindowsPush } = useNotificationCenter();

  if (windowsPushState !== "off" && windowsPushState !== "blocked") {
    return null;
  }

  const blocked = windowsPushState === "blocked";
  const fullLabel = blocked ? "Liberar notificações no Windows" : "Ativar notificações no Windows";
  const shortLabel = blocked ? "Notificações bloqueadas" : "Ativar notificações";

  return (
    <Button
      type="button"
      size="sm"
      variant={blocked ? "outline" : "default"}
      disabled={windowsPushBusy}
      onClick={() => void enableWindowsPush()}
      title={fullLabel}
      aria-label={fullLabel}
      className="h-10 shrink-0 px-3 lg:px-4"
    >
      {windowsPushBusy ? (
        <LoaderCircle className="size-4 animate-spin" />
      ) : (
        <BellRing className="size-4" />
      )}
      <span className="hidden sm:inline lg:hidden">{shortLabel}</span>
      <span className="hidden lg:inline">{fullLabel}</span>
    </Button>
  );
}
