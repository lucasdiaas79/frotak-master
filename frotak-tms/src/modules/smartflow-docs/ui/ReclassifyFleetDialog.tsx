import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { Modal } from "@/components/Modal";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { reclassifySmartflowFreight } from "@/modules/smartflow-docs/container";
import { RECLASSIFY_MIN_REASON, reclassifyProblem } from "@/modules/smartflow-docs/domain/access";
import { smartflowErrorMessage } from "@/modules/smartflow-docs/domain/errors";
import {
  FLEET_TYPE_LABEL,
  isFleetType,
  type FleetType,
} from "@/modules/smartflow-docs/domain/fleetType";

const OPTIONS: Array<{ value: FleetType; description: string }> = [
  { value: "propria", description: "Cavalo, motorista e implementos da própria empresa." },
  { value: "terceiro", description: "Algum item da operação é de terceiro." },
];

/**
 * Troca do tipo de frota com motivo (D3): so por aqui, nunca pelo arraste do card. O banco confere
 * a permissao smartflow.freights.reclassify e grava o de/para na timeline.
 */
export function ReclassifyFleetDialog({
  open,
  onOpenChange,
  freightId,
  freightCode,
  current,
  locked,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  freightId: string;
  freightCode: string;
  current: FleetType;
  locked: boolean;
  onDone?: (fleetType: FleetType) => void;
}) {
  const [next, setNext] = useState<FleetType>(current === "propria" ? "terceiro" : "propria");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setNext(current === "propria" ? "terceiro" : "propria");
    setReason("");
  }, [open, current]);

  const problem = reclassifyProblem(current, next, reason);
  const reasonLength = reason.trim().length;

  async function submit() {
    if (problem) {
      toast.error(smartflowErrorMessage(problem));
      return;
    }
    setSaving(true);
    const result = await reclassifySmartflowFreight({ freightId, current, next, reason });
    setSaving(false);
    if (!result.ok) {
      toast.error("Não foi possível reclassificar", { description: result.message });
      return;
    }
    toast.success("Frete reclassificado", {
      description: `${freightCode}: ${FLEET_TYPE_LABEL[result.previousFleetType]} → ${FLEET_TYPE_LABEL[result.fleetType]}`,
    });
    onDone?.(result.fleetType);
    onOpenChange(false);
  }

  return (
    <Modal
      open={open}
      onOpenChange={(value) => !saving && onOpenChange(value)}
      title={`Reclassificar ${freightCode}`}
      description="A classificação define em qual Kanban o frete aparece e quais documentos ele exige."
      size="sm"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancelar
          </Button>
          <Button onClick={() => void submit()} disabled={saving || !!problem}>
            {saving ? "Salvando..." : "Reclassificar"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-[12px] text-muted-foreground">
          Hoje: <strong className="text-foreground">{FLEET_TYPE_LABEL[current]}</strong>
        </p>
        <RadioGroup
          value={next}
          onValueChange={(value) => isFleetType(value) && setNext(value)}
          aria-label="Nova classificação"
        >
          {OPTIONS.map((option) => (
            <Label
              key={option.value}
              htmlFor={`smartflow-fleet-${option.value}`}
              className={cn(
                "flex cursor-pointer items-start gap-3 rounded-2xl border p-3 transition",
                next === option.value
                  ? "border-primary/45 bg-primary/5"
                  : "border-border hover:border-primary/30",
                option.value === current && "cursor-not-allowed opacity-60",
              )}
            >
              <RadioGroupItem
                id={`smartflow-fleet-${option.value}`}
                value={option.value}
                disabled={option.value === current}
                className="mt-0.5"
              />
              <span className="min-w-0">
                <span className="block text-[13px] font-bold text-foreground">
                  {FLEET_TYPE_LABEL[option.value]}
                  {option.value === current ? " (atual)" : ""}
                </span>
                <span className="mt-0.5 block text-[11.5px] font-normal leading-relaxed text-muted-foreground">
                  {option.description}
                </span>
              </span>
            </Label>
          ))}
        </RadioGroup>

        {locked && (
          <div className="flex items-start gap-2.5 rounded-2xl border border-warning/30 bg-warning/10 p-3">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              Este frete já enviou CT-e, CIOT ou MDF-e. A reclassificação não altera esses
              documentos: confira cada um depois.
            </p>
          </div>
        )}

        <div className="space-y-2">
          <Label htmlFor="smartflow-reclassify-reason" className="text-[12px]">
            Motivo
          </Label>
          <Textarea
            id="smartflow-reclassify-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Ex.: cavalo arrendado com motorista da casa"
            rows={3}
            maxLength={500}
          />
          <p
            className={cn(
              "text-[11px]",
              reasonLength >= RECLASSIFY_MIN_REASON ? "text-muted-foreground" : "text-warning",
            )}
          >
            {reasonLength >= RECLASSIFY_MIN_REASON
              ? "O motivo fica registrado no histórico do frete."
              : `Mínimo de ${RECLASSIFY_MIN_REASON} caracteres (${reasonLength}/${RECLASSIFY_MIN_REASON}).`}
          </p>
        </div>
      </div>
    </Modal>
  );
}
