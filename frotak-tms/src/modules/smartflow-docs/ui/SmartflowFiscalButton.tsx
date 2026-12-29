import { useState } from "react";
import { FileCheck2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { canSmartflow } from "@/modules/smartflow-docs/domain/access";
import {
  CadastroFiscalDialog,
  type FiscalTarget,
} from "@/modules/smartflow-docs/ui/CadastroFiscalDialog";
import { useSmartflowAccess } from "@/modules/smartflow-docs/ui/useSmartflowReadiness";

/**
 * Acesso aos dados fiscais pela tela de cadastro (D33). Sem o modulo, ou sem permissao de preparar
 * documentos, nao aparece: o cadastro fica como hoje (D2).
 */
export function SmartflowFiscalButton({
  targets,
  label,
}: {
  targets: FiscalTarget[];
  /** Nome do registro, para leitor de tela. */
  label: string;
}) {
  const access = useSmartflowAccess();
  const [open, setOpen] = useState(false);
  if (!access || !canSmartflow(access, "smartflow.documents.prepare") || targets.length === 0) {
    return null;
  }
  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        className="size-8 rounded-full text-muted-foreground hover:bg-primary/10 hover:text-primary"
        title="Dados fiscais (SmartFlow)"
        aria-label={`Dados fiscais de ${label}`}
        data-smartflow-fiscal-button={targets.map((target) => target.id).join(",")}
        onClick={() => setOpen(true)}
      >
        <FileCheck2 className="size-3.5" />
      </Button>
      {open && (
        <CadastroFiscalDialog
          open
          onOpenChange={setOpen}
          targets={targets}
          tenantId={access.tenantId}
        />
      )}
    </>
  );
}
