import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ErrorBlock, LoadingBlock } from "@/modules/control-panel/ui/shared";
import type { FiscalOverview } from "@/modules/smartflow-fiscal/domain/fiscal";
import { loadSmartflowFiscalFn } from "@/modules/smartflow-fiscal/server";
import { AnttSection } from "@/modules/smartflow-fiscal/ui/AnttSection";
import { EmitterSection } from "@/modules/smartflow-fiscal/ui/EmitterSection";
import { FocusSection } from "@/modules/smartflow-fiscal/ui/FocusSection";
import { Notice } from "@/modules/smartflow-fiscal/ui/fiscal-ui";

/**
 * Aba "Fiscal" da ficha do cliente (SmartFlow, demandas 05 e 06): empresa emitente, Focus NF e
 * ANTT. Aparece mesmo com o SmartFlow desligado, para configurar antes de ligar.
 */
export function ClientFiscalTab({
  tenantId,
  canOperate,
}: {
  tenantId: string;
  canOperate: boolean;
}) {
  const queryClient = useQueryClient();
  const queryKey = ["clients", "smartflow-fiscal", tenantId];
  const query = useQuery({
    queryKey,
    queryFn: () => loadSmartflowFiscalFn({ data: { tenantId } }),
  });

  if (query.isLoading) return <LoadingBlock label="Carregando configuração fiscal..." />;
  if (query.isError || !query.data) {
    return <ErrorBlock error={query.error} onRetry={() => void query.refetch()} />;
  }

  const overview = query.data;
  const onOverview = (next: FiscalOverview) => queryClient.setQueryData(queryKey, next);

  return (
    <div
      className="grid gap-4"
      data-fiscal-tab
      data-module-enabled={overview.moduleEnabled ? "true" : "false"}
    >
      {overview.moduleEnabled ? null : (
        <Notice tone="info">
          O SmartFlow está desligado para este cliente. A configuração fica gravada e passa a valer
          quando o módulo for ligado em Produtos e módulos.
        </Notice>
      )}
      <EmitterSection
        tenantId={tenantId}
        overview={overview}
        canOperate={canOperate}
        onOverview={onOverview}
      />
      <FocusSection
        tenantId={tenantId}
        overview={overview}
        canOperate={canOperate}
        onOverview={onOverview}
      />
      <AnttSection
        tenantId={tenantId}
        overview={overview}
        canOperate={canOperate}
        onOverview={onOverview}
      />
    </div>
  );
}
