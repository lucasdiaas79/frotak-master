import { useState } from "react";
import { AlertTriangle, CheckCircle2, Eye, FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  openSmartflowPackageItem,
  type SmartflowPackageItem,
  type SmartflowPackageState,
} from "@/lib/smartflowPackage";
import { cn } from "@/lib/utils";

const KIND_LABEL: Record<SmartflowPackageItem["kind"], string> = {
  dacte: "DACTE",
  damdfe: "DAMDFE",
  ciot: "CIOT",
  nfe: "NF-e",
  anexo: "Anexo",
};

const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });

function formatDate(value: string | null) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : dateTime.format(date);
}

/**
 * Pacote documental na etapa CT-e / MDF-e (38): os documentos que a expedicao enviou, para abrir
 * e conferir antes de confirmar o recebimento. O botao de confirmar fica na barra da viagem.
 */
export function SmartflowPackagePanel({
  state,
  onViewed,
}: {
  state: SmartflowPackageState;
  onViewed: () => void;
}) {
  const [opening, setOpening] = useState<string | null>(null);
  const pkg = state.package;

  if (!pkg) {
    return (
      <div
        data-driver-package="aguardando"
        className="mt-2 flex w-full flex-col items-center gap-2 rounded-3xl border border-border bg-surface-2/40 p-4 py-5 text-center"
      >
        <span className="relative grid h-12 w-12 place-items-center">
          <span className="absolute inset-0 rounded-full bg-primary/15 [animation:pulse-ring_1.8s_ease-out_infinite]" />
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        </span>
        <span>
          <span className="block text-[15px] font-bold">Aguardando o pacote de documentos</span>
          <span className="mt-0.5 block text-[12px] text-muted-foreground">
            A expedição envia o CT-e, o MDF-e e o CIOT assim que ficarem prontos.
          </span>
        </span>
      </div>
    );
  }

  const open = async (entry: SmartflowPackageItem) => {
    setOpening(entry.key);
    try {
      const url = await openSmartflowPackageItem(pkg, entry);
      // Com "noopener" o window.open sempre devolve null e o app sairia da propria aba para o
      // PDF. Abre a aba, corta o vinculo com o app e so usa a aba atual se o celular bloquear.
      const opened = window.open(url, "_blank");
      if (opened) opened.opener = null;
      else window.location.assign(url);
      window.setTimeout(onViewed, 800);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível abrir o documento");
    } finally {
      setOpening(null);
    }
  };

  return (
    <div
      data-driver-package={
        pkg.outdated ? "desatualizado" : pkg.confirmedAt ? "confirmado" : "enviado"
      }
      data-driver-package-version={pkg.version}
      className="mt-2 space-y-2.5 rounded-3xl border border-border bg-surface-2/40 p-3.5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[14px] font-extrabold">Documentos da viagem</p>
          <p className="text-[11.5px] text-muted-foreground">
            Versão {pkg.version} · enviada em {formatDate(pkg.sentAt) ?? "-"}
          </p>
        </div>
        {pkg.confirmedAt && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/12 px-2.5 py-1 text-[11px] font-bold text-primary">
            <CheckCircle2 className="h-3.5 w-3.5" /> Recebido
          </span>
        )}
      </div>
      {pkg.outdated && (
        <p
          data-driver-package-outdated
          className="flex items-start gap-2 rounded-2xl border border-warning/30 bg-warning/10 px-3 py-2 text-[12px] leading-snug text-foreground"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          <span>
            A expedição está atualizando os documentos desta viagem. Aguarde a versão nova para
            confirmar o recebimento.
          </span>
        </p>
      )}
      {pkg.note && (
        <p
          data-driver-package-note
          className="rounded-2xl bg-background px-3 py-2 text-[12px] leading-snug text-foreground"
        >
          {pkg.note}
        </p>
      )}
      <ul className="space-y-2">
        {pkg.items.map((entry) => {
          const viewed = pkg.views[entry.key];
          const canOpen = !!entry.storageBucket && !!entry.storagePath;
          return (
            <li
              key={entry.key}
              data-driver-package-item={entry.kind}
              data-driver-package-viewed={viewed ? "true" : "false"}
              className="space-y-1.5 rounded-2xl border border-border bg-background px-3 py-2.5"
            >
              <div className="flex items-center gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary/12 text-primary">
                  <FileText className="h-4.5 w-4.5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-bold">{entry.label}</p>
                  <p className="truncate text-[11px] text-muted-foreground">
                    {KIND_LABEL[entry.kind]}
                    {viewed ? ` · aberto em ${formatDate(viewed)}` : ""}
                  </p>
                </div>
                {canOpen && (
                  <button
                    type="button"
                    data-driver-package-open={entry.kind}
                    onClick={() => void open(entry)}
                    disabled={opening !== null}
                    className={cn(
                      "inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-2xl px-3 text-[12px] font-bold disabled:opacity-60",
                      viewed ? "bg-surface-2 text-foreground" : "bg-primary/12 text-primary",
                    )}
                  >
                    {opening === entry.key ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                    Abrir
                  </button>
                )}
              </div>
              {entry.notice && (
                <p
                  data-driver-package-notice
                  className="rounded-xl border border-warning/30 bg-warning/10 px-2.5 py-1.5 text-[11.5px] leading-snug text-foreground"
                >
                  Aviso da ANTT: {entry.notice}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {!pkg.outdated && !pkg.confirmedAt && (
        <p className="text-[11.5px] leading-snug text-muted-foreground">
          Confira os documentos e toque em <strong>Confirmar recebimento</strong> para seguir
          viagem.
        </p>
      )}
    </div>
  );
}
