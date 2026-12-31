import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import {
  AlertTriangle,
  ArrowRight,
  FileWarning,
  History,
  RefreshCw,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { Modal } from "@/components/Modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  manualMoveRequirements,
  manualTargetByCode,
  manualTargetsForMacroStage,
  pendingDocumentLabel,
  skippedTargetLabels,
} from "@/modules/fleet-core/domain/freightKanban";
import type {
  ManualTargetCode,
  PendingFreightDocument,
} from "@/modules/fleet-core/domain/freightKanban";
import { freightMacroStageById } from "@/modules/fleet-core/domain/freightWorkflow";
import type {
  FreightBoardProfile,
  FreightMacroStageId,
} from "@/modules/fleet-core/domain/freightWorkflow";
import { manualMoveFreightCard, uploadFreightDocument } from "@/modules/fleet-core/container";
import { WorkflowConflictError } from "@/modules/fleet-core/domain/fleetOperations";
import type { FreightDocument, Vehicle } from "@/lib/types";

const INFORMATION_SOURCES = [
  { value: "ligacao_motorista", label: "Ligação do motorista" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "rastreamento", label: "Rastreamento" },
  { value: "cliente_remetente", label: "Cliente/remetente" },
  { value: "destinatario", label: "Destinatário" },
  { value: "equipe_patio", label: "Equipe de pátio" },
  { value: "informacao_interna", label: "Informação interna" },
  { value: "correcao_operacional", label: "Correção operacional" },
  { value: "outra", label: "Outra fonte" },
];

const UPLOAD_STATUS: Record<PendingFreightDocument, string> = {
  nota_fiscal: "em-conferencia",
  cte_mdfe: "anexado",
  comprovante_descarga: "anexado",
};

function localDateTimeValue(date: Date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function parseTons(value: string) {
  const parsed = Number(value.replace(/\./g, "").replace(",", "."));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

interface ManualMoveDialogProps {
  open: boolean;
  vehicle: Vehicle | null;
  targetMacroStage: FreightMacroStageId | null;
  /** Microetapa já escolhida (ex.: botão "Registrar" do passo seguinte do motorista). */
  initialTargetCode?: ManualTargetCode | null;
  documents: FreightDocument[];
  /** Quadro com o SmartFlow ligado: coluna Documentação (decisões D4 e D22). */
  boardProfile?: FreightBoardProfile;
  /** SmartFlow ligado: CT-e autorizado, encerrado ou dispensado no frete (Onda 7). */
  smartflowCteReady?: boolean;
  onOpenChange: (open: boolean) => void;
  onApplied: (vehicle: Vehicle) => void | Promise<void>;
  onConflict: () => void | Promise<void>;
  onDocumentsChanged?: () => void | Promise<void>;
}

export function ManualMoveDialog({
  open,
  vehicle,
  targetMacroStage,
  initialTargetCode,
  documents,
  boardProfile = "classic",
  smartflowCteReady = false,
  onOpenChange,
  onApplied,
  onConflict,
  onDocumentsChanged,
}: ManualMoveDialogProps) {
  const targets = useMemo(
    () => (targetMacroStage ? manualTargetsForMacroStage(targetMacroStage, boardProfile) : []),
    [targetMacroStage, boardProfile],
  );
  const [targetCode, setTargetCode] = useState<ManualTargetCode | "">("");
  const [reason, setReason] = useState("");
  const [informationSource, setInformationSource] = useState("");
  const [occurredAt, setOccurredAt] = useState(() => localDateTimeValue(new Date()));
  const [observation, setObservation] = useState("");
  const [unloadedTons, setUnloadedTons] = useState("");
  const [uploadedDocuments, setUploadedDocuments] = useState<FreightDocument[]>([]);
  const [uploadingKind, setUploadingKind] = useState<PendingFreightDocument | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingUploadKind = useRef<PendingFreightDocument | null>(null);

  useEffect(() => {
    if (!open) return;
    const initial =
      initialTargetCode && targets.some((target) => target.code === initialTargetCode)
        ? initialTargetCode
        : (targets[0]?.code ?? "");
    setTargetCode(initial);
    setReason("");
    setInformationSource("");
    setOccurredAt(localDateTimeValue(new Date()));
    setObservation("");
    setUnloadedTons("");
    setUploadedDocuments([]);
  }, [open, targets, initialTargetCode]);

  const selectedTarget = targetCode ? manualTargetByCode(targetCode) : null;
  const allDocuments = useMemo(
    () => [...documents, ...uploadedDocuments],
    [documents, uploadedDocuments],
  );
  const requirements =
    vehicle && selectedTarget
      ? manualMoveRequirements(vehicle, selectedTarget, allDocuments, { smartflowCteReady })
      : null;
  const missingDocuments = requirements?.missingDocuments ?? [];
  const skippedStages =
    vehicle && selectedTarget ? skippedTargetLabels(vehicle, selectedTarget) : [];
  const blocked = missingDocuments.length > 0 || !!requirements?.invoiceApprovalRequired;
  const targetMacroLabel = targetMacroStage
    ? freightMacroStageById(targetMacroStage, boardProfile).label
    : "Destino";

  function chooseFile(kind: PendingFreightDocument) {
    pendingUploadKind.current = kind;
    fileInputRef.current?.click();
  }

  async function uploadMissingDocument(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    const kind = pendingUploadKind.current;
    event.target.value = "";
    if (!file || !kind || !vehicle?.currentFreightId) return;
    try {
      setUploadingKind(kind);
      const uploaded = await uploadFreightDocument({
        vehicleId: vehicle.id,
        freightId: vehicle.currentFreightId,
        driverId: vehicle.driverId,
        kind,
        file,
        source: "gestao_central",
        status: UPLOAD_STATUS[kind],
      });
      setUploadedDocuments((current) => [...current, uploaded]);
      toast.success(`${pendingDocumentLabel(kind)} anexado ao frete.`);
      await onDocumentsChanged?.();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : `Não foi possível anexar ${pendingDocumentLabel(kind).toLowerCase()}.`,
      );
    } finally {
      setUploadingKind(null);
    }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!vehicle || !selectedTarget) return;
    if (reason.trim().length < 8) {
      toast.error("Informe um motivo com pelo menos 8 caracteres.");
      return;
    }
    if (!informationSource) {
      toast.error("Selecione a fonte da informação.");
      return;
    }
    if (blocked) {
      toast.error("Regularize os documentos da etapa antes de mover o frete.");
      return;
    }
    const tons = parseTons(unloadedTons);
    if (requirements?.unloadedTonsRequired && !tons) {
      toast.error("Informe as toneladas descarregadas.");
      return;
    }

    const parsedDate = new Date(occurredAt);
    if (Number.isNaN(parsedDate.getTime()) || parsedDate.getTime() > Date.now() + 5 * 60_000) {
      toast.error("Informe uma data e hora válidas, que não estejam no futuro.");
      return;
    }

    try {
      setSubmitting(true);
      const updated = await manualMoveFreightCard({
        vehicle,
        targetCode: selectedTarget.code,
        reason,
        informationSource,
        occurredAt: parsedDate.toISOString(),
        observation,
        unloadedTons: requirements?.unloadedTonsRequired ? tons : undefined,
      });
      await onApplied(updated);
      toast.success(`${vehicle.plate}: ${selectedTarget.label}.`);
      onOpenChange(false);
    } catch (error) {
      if (error instanceof WorkflowConflictError) {
        await onConflict();
        toast.warning("O frete mudou enquanto o modal estava aberto. Os dados foram recarregados.");
        onOpenChange(false);
        return;
      }
      toast.error(error instanceof Error ? error.message : "Não foi possível mover o card.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Conciliação manual da etapa"
      description="Movimentação auditada pela expedição, quando o motorista não usa o app"
      size="lg"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button
            type="submit"
            form="manual-freight-move-form"
            disabled={submitting || blocked || !!uploadingKind}
          >
            {submitting ? "Aplicando..." : "Confirmar movimentação"}
          </Button>
        </div>
      }
    >
      <form id="manual-freight-move-form" onSubmit={submit} className="space-y-4">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,.pdf,.xml"
          className="hidden"
          onChange={(event) => void uploadMissingDocument(event)}
        />

        <div className="flex items-center gap-3 rounded-2xl border border-border bg-surface-2/55 p-4">
          <div className="min-w-0 flex-1">
            <div className="label-tiny">Veículo</div>
            <div className="mt-1 font-sans text-[16px] font-black">{vehicle?.plate ?? "-"}</div>
          </div>
          <ArrowRight className="size-4 shrink-0 text-primary" />
          <div className="min-w-0 flex-1 text-right">
            <div className="label-tiny">Macrocoluna de destino</div>
            <div className="mt-1 truncate text-[14px] font-extrabold text-primary">
              {targetMacroLabel}
            </div>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <div className="space-y-2">
            <Label>Microetapa exata</Label>
            <Select
              value={targetCode}
              onValueChange={(value) => setTargetCode(value as ManualTargetCode)}
            >
              <SelectTrigger className="h-11">
                <SelectValue placeholder="Selecione a microetapa" />
              </SelectTrigger>
              <SelectContent>
                {targets.map((target) => (
                  <SelectItem key={target.code} value={target.code}>
                    {target.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {selectedTarget && (
              <p className="text-[12px] leading-relaxed text-muted-foreground">
                {selectedTarget.description}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label>Fonte da informação</Label>
            <Select value={informationSource} onValueChange={setInformationSource}>
              <SelectTrigger className="h-11">
                <SelectValue placeholder="Selecione a fonte" />
              </SelectTrigger>
              <SelectContent>
                {INFORMATION_SOURCES.map((source) => (
                  <SelectItem key={source.value} value={source.value}>
                    {source.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="manual-move-occurred-at">Data e hora real da ocorrência</Label>
            <Input
              id="manual-move-occurred-at"
              type="datetime-local"
              value={occurredAt}
              max={localDateTimeValue(new Date())}
              onChange={(event) => setOccurredAt(event.target.value)}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="manual-move-reason">Motivo obrigatório</Label>
            <Input
              id="manual-move-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Ex.: motorista informou a etapa por telefone"
              required
            />
          </div>
        </div>

        {requirements?.unloadedTonsRequired && (
          <div className="space-y-2">
            <Label htmlFor="manual-move-unloaded-tons">Toneladas descarregadas</Label>
            <Input
              id="manual-move-unloaded-tons"
              inputMode="decimal"
              value={unloadedTons}
              onChange={(event) => setUnloadedTons(event.target.value)}
              placeholder="Ex.: 32,5"
              required
            />
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              No frete por tonelada, o valor final é calculado com esta quantidade.
            </p>
          </div>
        )}

        <div className="space-y-2">
          <Label htmlFor="manual-move-observation">Observação</Label>
          <Textarea
            id="manual-move-observation"
            value={observation}
            onChange={(event) => setObservation(event.target.value)}
            placeholder="Detalhes adicionais da conciliação operacional..."
            rows={3}
          />
        </div>

        {skippedStages.length > 0 && (
          <div className="flex items-start gap-3 rounded-2xl border border-warning/30 bg-warning/10 p-4">
            <AlertTriangle className="mt-0.5 size-5 shrink-0 text-warning" />
            <div>
              <div className="text-[13px] font-extrabold text-foreground">Etapas serão puladas</div>
              <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
                {skippedStages.join(", ")}. O histórico anterior será preservado e o salto ficará
                registrado na auditoria.
              </p>
            </div>
          </div>
        )}

        {requirements?.backward && (
          <div className="flex items-start gap-3 rounded-2xl border border-blue-500/30 bg-blue-500/10 p-4">
            <History className="mt-0.5 size-5 shrink-0 text-blue-400" />
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              Este movimento volta o frete para uma etapa anterior. Nenhum evento será apagado; uma
              correção manual será adicionada ao histórico.
            </p>
          </div>
        )}

        {requirements?.invoiceApprovalRequired && (
          <div className="flex items-start gap-3 rounded-2xl border border-warning/30 bg-warning/10 p-4">
            <FileWarning className="mt-0.5 size-5 shrink-0 text-warning" />
            <div>
              <div className="text-[13px] font-extrabold">Nota fiscal em conferência</div>
              <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
                Confira e aprove a nota no detalhe do frete. O CT-e/MDF-e só é liberado depois da
                aprovação.
              </p>
            </div>
          </div>
        )}

        {missingDocuments.length > 0 ? (
          <div className="rounded-2xl border border-warning/30 bg-warning/10 p-4">
            <div className="flex items-start gap-3">
              <FileWarning className="mt-0.5 size-5 shrink-0 text-warning" />
              <div>
                <div className="text-[13px] font-extrabold">Documento obrigatório da etapa</div>
                <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
                  A movimentação manual não substitui os documentos exigidos. Anexe ao frete atual
                  para continuar.
                </p>
              </div>
            </div>
            <div className="mt-3 space-y-2">
              {missingDocuments.map((kind) => {
                const waitsApproval =
                  kind === "cte_mdfe" && !!requirements?.invoiceApprovalRequired;
                return (
                  <div
                    key={kind}
                    className="flex items-center justify-between gap-3 rounded-xl border border-warning/25 bg-background/30 p-3"
                  >
                    <span className="text-[12.5px] font-semibold text-foreground">
                      {pendingDocumentLabel(kind)}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!!uploadingKind || waitsApproval}
                      onClick={() => chooseFile(kind)}
                    >
                      {uploadingKind === kind ? (
                        <RefreshCw className="size-4 animate-spin" />
                      ) : (
                        <Upload className="size-4" />
                      )}
                      {uploadingKind === kind ? "Anexando..." : "Anexar"}
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>
        ) : !requirements?.invoiceApprovalRequired ? (
          <div className="flex items-start gap-3 rounded-2xl border border-success/25 bg-success/10 p-4">
            <ShieldCheck className="mt-0.5 size-5 shrink-0 text-success" />
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              Os documentos exigidos para a microetapa estão vinculados ao frete atual.
            </p>
          </div>
        ) : null}
      </form>
    </Modal>
  );
}
