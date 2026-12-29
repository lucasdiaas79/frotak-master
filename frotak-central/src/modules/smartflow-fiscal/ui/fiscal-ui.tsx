import { useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { when } from "@/modules/smartflow-fiscal/ui/use-fiscal-action";
import {
  ENVIRONMENT_LABEL,
  FISCAL_ENVIRONMENTS,
  type FiscalEnvironment,
  type IntegrationTest,
} from "@/modules/smartflow-fiscal/domain/fiscal";

export function Notice({
  tone,
  children,
  ...rest
}: {
  tone: "success" | "danger" | "warning" | "info";
  children: ReactNode;
} & Record<`data-${string}`, string | undefined>) {
  const classes = {
    success: "border-success/30 bg-success/5",
    danger: "border-destructive/30 bg-destructive/5 text-destructive",
    warning: "border-warning/30 bg-warning/10",
    info: "border-border bg-background/40 text-muted-foreground",
  }[tone];
  return (
    <div className={`rounded-xl border px-3 py-2 text-xs ${classes}`} {...rest}>
      {children}
    </div>
  );
}

/** Resultado do ultimo teste de um ambiente. */
export function TestLine({
  environment,
  test,
  children,
}: {
  environment: FiscalEnvironment;
  test: IntegrationTest | undefined;
  children?: ReactNode;
}) {
  if (!test) {
    return (
      <p
        className="text-[11px] text-muted-foreground"
        data-fiscal-test={environment}
        data-ok="none"
      >
        Ainda não testado em {ENVIRONMENT_LABEL[environment].toLowerCase()}.
      </p>
    );
  }
  return (
    <Notice
      tone={test.ok ? "success" : "danger"}
      data-fiscal-test={environment}
      data-ok={test.ok ? "true" : "false"}
    >
      <p className="flex items-start gap-2 font-medium">
        {test.ok ? (
          <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-success" />
        ) : (
          <XCircle className="mt-0.5 size-3.5 shrink-0" />
        )}
        <span>{test.message}</span>
      </p>
      {children}
      {test.at ? (
        <p className="mt-1 text-[11px] text-muted-foreground">
          Testado em {when(test.at, test.by)}.
        </p>
      ) : null}
    </Notice>
  );
}

export function GapList({ gaps }: { gaps: string[] }) {
  if (!gaps.length) return null;
  return (
    <Notice tone="warning" data-fiscal-gaps={String(gaps.length)}>
      <p className="flex items-center gap-2 font-semibold">
        <AlertTriangle className="size-3.5 text-warning" />
        Para ativar falta:
      </p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">
        {gaps.map((gap) => (
          <li key={gap}>{gap}</li>
        ))}
      </ul>
    </Notice>
  );
}

/** Homologacao ou producao. Producao pede confirmacao. */
export function EnvironmentSwitch({
  value,
  disabled,
  section,
  productionWarning,
  onChange,
}: {
  value: FiscalEnvironment;
  disabled: boolean;
  section: string;
  productionWarning: string;
  onChange: (environment: FiscalEnvironment, confirmProduction: boolean) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs text-muted-foreground">Ambiente de emissão</span>
      <div
        className="inline-flex rounded-full border border-border bg-background/40 p-0.5"
        role="group"
      >
        {FISCAL_ENVIRONMENTS.map((environment) => {
          const selected = environment === value;
          return (
            <button
              key={environment}
              type="button"
              aria-pressed={selected}
              data-fiscal-env-option={environment}
              data-section={section}
              disabled={disabled || selected}
              onClick={() =>
                environment === "producao" ? setConfirm(true) : onChange(environment, false)
              }
              className={
                selected
                  ? "rounded-full bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground"
                  : "rounded-full px-3 py-1 text-xs text-muted-foreground hover:text-foreground disabled:opacity-60"
              }
            >
              {ENVIRONMENT_LABEL[environment]}
            </button>
          );
        })}
      </div>
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent data-fiscal-production-confirm={section}>
          <DialogHeader>
            <DialogTitle>Usar o ambiente de produção?</DialogTitle>
            <DialogDescription>{productionWarning}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(false)}>
              Cancelar
            </Button>
            <Button
              onClick={() => {
                setConfirm(false);
                onChange("producao", true);
              }}
            >
              Usar produção
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function RemoveDialog({
  open,
  title,
  description,
  busy,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancelar
          </Button>
          <Button onClick={onConfirm} disabled={busy}>
            {busy ? "Removendo..." : "Remover"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
