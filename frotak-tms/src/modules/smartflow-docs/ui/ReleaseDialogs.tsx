import { useEffect, useState } from "react";
import { AlertTriangle, Paperclip } from "lucide-react";
import { toast } from "sonner";
import { Modal } from "@/components/Modal";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { cn } from "@/lib/utils";
import {
  authorizeSmartflowReleaseOverride,
  reconcileSmartflowTrip,
  registerSmartflowPackageDelivery,
  sendSmartflowPackage,
} from "@/modules/smartflow-docs/container";
import { smartflowErrorMessage } from "@/modules/smartflow-docs/domain/errors";
import {
  DELIVERY_CHANNELS,
  DELIVERY_CHANNEL_LABEL,
  DELIVERY_REASON_MIN,
  OFFICIAL_STREAMS,
  PACKAGE_NOTE_MAX,
  RECONCILE_REASON_MIN,
  RECONCILE_SOURCES,
  RECONCILE_SOURCE_LABEL,
  RECONCILE_STEP_LABEL,
  RELEASE_REASON_MIN,
  REQUIREMENT_STREAMS,
  REQUIREMENT_STREAM_LABEL,
  REASON_MAX,
  currentPackage,
  deliveryProblem,
  isRequired,
  officialDocumentLabel,
  overrideProblem,
  reconcileProblem,
  type DeliveryChannel,
  type ReconcileSource,
  type ReconcileStep,
  type RequirementStream,
  type TripSnapshot,
} from "@/modules/smartflow-docs/domain/release";

function localDateTimeValue(date: Date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function DialogError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      data-release-dialog-error
      className="rounded-2xl border border-destructive/25 bg-destructive/10 p-3 text-[12px] text-destructive"
    >
      {message}
    </p>
  );
}

function Counter({ length, min, max }: { length: number; min: number; max: number }) {
  const bad = length > 0 && (length < min || length > max);
  return (
    <p className={cn("text-[11px]", bad ? "text-destructive" : "text-muted-foreground")}>
      {length}/{max} · mínimo de {min} caracteres. O texto vai para o histórico do frete.
    </p>
  );
}

// ------------------------------------------------------------------ envio do pacote (37)

export function PackageSendDialog({
  open,
  trip,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  trip: TripSnapshot;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = currentPackage(trip);

  useEffect(() => {
    if (open) {
      setNote("");
      setError(null);
    }
  }, [open]);

  async function submit() {
    setSaving(true);
    setError(null);
    const result = await sendSmartflowPackage({ freightId: trip.freightId, note });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success(`Pacote enviado (versão ${result.value.version})`, {
      description:
        result.value.channel === "app"
          ? "O motorista recebe no App Motorista e confirma o recebimento."
          : "Entregue os arquivos ao motorista e registre a entrega.",
    });
    onDone();
    onOpenChange(false);
  }

  return (
    <Modal
      open={open}
      onOpenChange={(value) => !saving && onOpenChange(value)}
      title={
        current
          ? `Reenviar o pacote (versão ${current.version + 1})`
          : "Enviar o pacote ao motorista"
      }
      description="O pacote leva só os documentos vigentes deste frete. Cada envio vira uma versão; a anterior fica substituída e o motorista confirma de novo."
      size="md"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Voltar
          </Button>
          <Button
            data-release-confirm="send"
            onClick={() => void submit()}
            disabled={saving || note.trim().length > PACKAGE_NOTE_MAX}
          >
            {saving ? "Enviando..." : current ? "Reenviar pacote" : "Enviar pacote"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <ul className="space-y-1 rounded-2xl border border-border bg-surface-2/45 p-3 text-[12px]">
          {trip.preview.items.map((item) => (
            <li key={item.key} data-package-send-item={item.kind} className="text-foreground">
              {item.label}
              {item.detail ? <span className="text-muted-foreground"> · {item.detail}</span> : null}
            </li>
          ))}
        </ul>
        <p className="text-[11.5px] leading-relaxed text-muted-foreground">
          {trip.driver?.app
            ? `${trip.driver.name} recebe no App Motorista, abre os arquivos e confirma.`
            : "O motorista não usa o App Motorista: depois do envio, registre como entregou os arquivos (WhatsApp, e-mail ou impresso)."}
        </p>
        <div className="space-y-2">
          <Label htmlFor="package-note" className="text-[12px]">
            Observação para o motorista (opcional)
          </Label>
          <Textarea
            id="package-note"
            data-package-note
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={2}
            maxLength={PACKAGE_NOTE_MAX + 50}
            placeholder="Ex.: confira o DAMDFE antes de sair"
          />
        </div>
        <DialogError message={error} />
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ entrega pela expedicao (D16)

export function PackageDeliveryDialog({
  open,
  trip,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  trip: TripSnapshot;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const current = currentPackage(trip);
  const [channel, setChannel] = useState<DeliveryChannel | "">("");
  const [reason, setReason] = useState("");
  const [occurredAt, setOccurredAt] = useState(() => localDateTimeValue(new Date()));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setChannel("");
      setReason("");
      setOccurredAt(localDateTimeValue(new Date()));
      setError(null);
    }
  }, [open]);

  const problem = current
    ? deliveryProblem({ channel, reason, occurredAt, sentAt: current.sentAt })
    : "SMARTFLOW_PACKAGE_NOT_SENT";

  async function submit() {
    if (!current || problem) {
      setError(smartflowErrorMessage(problem ?? "SMARTFLOW_PACKAGE_NOT_SENT"));
      return;
    }
    setSaving(true);
    setError(null);
    const result = await registerSmartflowPackageDelivery({
      freightId: trip.freightId,
      channel,
      reason,
      occurredAt,
      sentAt: current.sentAt,
    });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success("Entrega registrada", { description: "O recebimento do pacote foi confirmado." });
    onDone();
    onOpenChange(false);
  }

  return (
    <Modal
      open={open}
      onOpenChange={(value) => !saving && onOpenChange(value)}
      title={`Registrar a entrega do pacote${current ? ` (versão ${current.version})` : ""}`}
      description="Sem o App Motorista, a expedição registra como entregou os arquivos e quando o motorista recebeu."
      size="md"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Voltar
          </Button>
          <Button
            data-release-confirm="deliver"
            onClick={() => void submit()}
            disabled={saving || !!problem}
          >
            {saving ? "Registrando..." : "Registrar entrega"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="delivery-channel" className="text-[12px]">
              Como foi entregue
            </Label>
            <Select
              value={channel || undefined}
              onValueChange={(next) => setChannel(next as DeliveryChannel)}
            >
              <SelectTrigger id="delivery-channel" data-delivery-channel>
                <SelectValue placeholder="Escolha o canal" />
              </SelectTrigger>
              <SelectContent>
                {DELIVERY_CHANNELS.map((item) => (
                  <SelectItem key={item} value={item} data-delivery-channel-option={item}>
                    {DELIVERY_CHANNEL_LABEL[item]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="delivery-at" className="text-[12px]">
              Recebido pelo motorista em
            </Label>
            <Input
              id="delivery-at"
              data-delivery-at
              type="datetime-local"
              value={occurredAt}
              max={localDateTimeValue(new Date())}
              onChange={(event) => setOccurredAt(event.target.value)}
            />
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="delivery-reason" className="text-[12px]">
            Como o motorista confirmou
          </Label>
          <Textarea
            id="delivery-reason"
            data-delivery-reason
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={3}
            maxLength={REASON_MAX + 50}
            placeholder="Ex.: PDFs enviados no WhatsApp do motorista, que respondeu recebido"
          />
          <Counter length={reason.trim().length} min={DELIVERY_REASON_MIN} max={REASON_MAX} />
        </div>
        <DialogError message={error} />
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ excecao (39)

export function ReleaseOverrideDialog({
  open,
  trip,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  trip: TripSnapshot;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problem = overrideProblem(reason);

  useEffect(() => {
    if (open) {
      setReason("");
      setAcknowledged(false);
      setError(null);
    }
  }, [open]);

  async function submit() {
    if (problem || !acknowledged) return;
    setSaving(true);
    setError(null);
    const result = await authorizeSmartflowReleaseOverride({ freightId: trip.freightId, reason });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success("Exceção autorizada", {
      description: "A próxima saída para a Descarga passa, uma vez, com estas pendências.",
    });
    onDone();
    onOpenChange(false);
  }

  return (
    <Modal
      open={open}
      onOpenChange={(value) => !saving && onOpenChange(value)}
      title="Liberar a viagem com exceção"
      description="A exceção vale uma vez, por 4 horas, e só para as pendências de agora. Quem autorizou e o motivo ficam no histórico."
      size="md"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Voltar
          </Button>
          <Button
            variant="destructive"
            data-release-confirm="override"
            onClick={() => void submit()}
            disabled={saving || !!problem || !acknowledged}
          >
            {saving ? "Autorizando..." : "Autorizar exceção"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <ul className="space-y-1">
          {trip.release.blockers.map((blocker) => (
            <li
              key={blocker.code}
              data-override-blocker={blocker.code}
              className="flex items-start gap-2 rounded-2xl border border-destructive/25 bg-destructive/10 px-3 py-1.5 text-[11.5px] text-foreground"
            >
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
              {blocker.message}
            </li>
          ))}
        </ul>
        <div className="space-y-2">
          <Label htmlFor="override-reason" className="text-[12px]">
            Motivo da exceção
          </Label>
          <Textarea
            id="override-reason"
            data-override-reason
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={3}
            maxLength={REASON_MAX + 50}
            placeholder="Ex.: SEFAZ fora do ar; o MDF-e sai na contingência antes da balança"
          />
          <Counter length={reason.trim().length} min={RELEASE_REASON_MIN} max={REASON_MAX} />
        </div>
        <Label
          htmlFor="override-ack"
          className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-destructive/25 bg-destructive/5 p-3 text-[12px] font-semibold"
        >
          <Checkbox
            id="override-ack"
            data-override-ack
            checked={acknowledged}
            onCheckedChange={(value) => setAcknowledged(value === true)}
            className="mt-0.5"
          />
          Assumo a saída da viagem com estas pendências.
        </Label>
        <DialogError message={error} />
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ conciliacao (40)

function availableSteps(trip: TripSnapshot): ReconcileStep[] {
  const steps: ReconcileStep[] = [];
  if (trip.driverConfirmedAt) steps.push("motorista_pendente");
  else if (trip.confirmationRequired) steps.push("motorista_confirmou");
  steps.push("exigencia");
  if (trip.officialDocuments.length > 0) steps.push("consulta_documento");
  return steps;
}

export function ReconcileDialog({
  open,
  trip,
  tenantId,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  trip: TripSnapshot;
  tenantId: string;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const steps = availableSteps(trip);
  const [step, setStep] = useState<ReconcileStep>(steps[0] ?? "exigencia");
  const [source, setSource] = useState<ReconcileSource | "">("");
  const [occurredAt, setOccurredAt] = useState(() => localDateTimeValue(new Date()));
  const [reason, setReason] = useState("");
  const [stream, setStream] = useState<RequirementStream | "">("");
  const [documentId, setDocumentId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setStep(availableSteps(trip)[0] ?? "exigencia");
      setSource("");
      setOccurredAt(localDateTimeValue(new Date()));
      setReason("");
      setStream("");
      setDocumentId("");
      setFile(null);
      setError(null);
    }
    // So ao abrir: o retrato do frete muda sozinho em tempo real.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Exigencia: a acao e sempre inverter o que vale hoje para a frente escolhida.
  const required = stream ? !isRequired(trip, stream) : undefined;
  const draft = {
    step,
    source,
    occurredAt,
    reason,
    stream,
    required,
    documentId,
    hasAttachment: !!file,
  };
  const problem = reconcileProblem(trip, draft);
  const needsFile =
    step === "exigencia" && !!stream && required === false && OFFICIAL_STREAMS.has(stream);

  async function submit() {
    if (problem) {
      setError(smartflowErrorMessage(problem));
      return;
    }
    setSaving(true);
    setError(null);
    const result = await reconcileSmartflowTrip(trip, { tenantId, draft, file });
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    toast.success("Conciliação registrada", { description: RECONCILE_STEP_LABEL[step] });
    onDone();
    onOpenChange(false);
  }

  return (
    <Modal
      open={open}
      onOpenChange={(value) => !saving && onOpenChange(value)}
      title="Conciliação manual"
      description="Para o que aconteceu fora do FrotaK. CT-e, CIOT e MDF-e não se alteram à mão: em divergência, o FrotaK consulta a integração de novo."
      size="md"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Voltar
          </Button>
          <Button
            data-release-confirm="reconcile"
            onClick={() => void submit()}
            disabled={saving || !!problem}
          >
            {saving ? "Registrando..." : "Registrar conciliação"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="reconcile-step" className="text-[12px]">
            O que está sendo conciliado
          </Label>
          <Select value={step} onValueChange={(next) => setStep(next as ReconcileStep)}>
            <SelectTrigger id="reconcile-step" data-reconcile-step>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {steps.map((item) => (
                <SelectItem key={item} value={item} data-reconcile-step-option={item}>
                  {RECONCILE_STEP_LABEL[item]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {step === "exigencia" && (
          <div className="space-y-2">
            <Label htmlFor="reconcile-stream" className="text-[12px]">
              Documento
            </Label>
            <Select
              value={stream || undefined}
              onValueChange={(next) => setStream(next as RequirementStream)}
            >
              <SelectTrigger id="reconcile-stream" data-reconcile-stream>
                <SelectValue placeholder="Escolha o documento" />
              </SelectTrigger>
              <SelectContent>
                {REQUIREMENT_STREAMS.map((item) => (
                  <SelectItem key={item} value={item} data-reconcile-stream-option={item}>
                    {REQUIREMENT_STREAM_LABEL[item]} ·{" "}
                    {isRequired(trip, item) ? "exigido → dispensar" : "dispensado → exigir"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {step === "consulta_documento" && (
          <div className="space-y-2">
            <Label htmlFor="reconcile-document" className="text-[12px]">
              Documento com divergência
            </Label>
            <Select value={documentId || undefined} onValueChange={setDocumentId}>
              <SelectTrigger id="reconcile-document" data-reconcile-document>
                <SelectValue placeholder="Escolha o documento" />
              </SelectTrigger>
              <SelectContent>
                {trip.officialDocuments.map((doc) => (
                  <SelectItem
                    key={doc.id}
                    value={doc.id}
                    data-reconcile-document-option={doc.docType}
                  >
                    {officialDocumentLabel(doc)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-[11px] text-muted-foreground">
              O FrotaK pede uma consulta agora à integração; só a resposta dela muda a situação.
            </p>
          </div>
        )}

        <div className="grid gap-3 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="reconcile-source" className="text-[12px]">
              Fonte da informação
            </Label>
            <Select
              value={source || undefined}
              onValueChange={(next) => setSource(next as ReconcileSource)}
            >
              <SelectTrigger id="reconcile-source" data-reconcile-source>
                <SelectValue placeholder="Escolha a fonte" />
              </SelectTrigger>
              <SelectContent>
                {RECONCILE_SOURCES.map((item) => (
                  <SelectItem key={item} value={item} data-reconcile-source-option={item}>
                    {RECONCILE_SOURCE_LABEL[item]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="reconcile-at" className="text-[12px]">
              Quando aconteceu
            </Label>
            <Input
              id="reconcile-at"
              data-reconcile-at
              type="datetime-local"
              value={occurredAt}
              max={localDateTimeValue(new Date())}
              onChange={(event) => setOccurredAt(event.target.value)}
            />
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="reconcile-reason" className="text-[12px]">
            Motivo
          </Label>
          <Textarea
            id="reconcile-reason"
            data-reconcile-reason
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={3}
            maxLength={REASON_MAX + 50}
            placeholder="Ex.: motorista confirmou por telefone que recebeu os documentos"
          />
          <Counter length={reason.trim().length} min={RECONCILE_REASON_MIN} max={REASON_MAX} />
        </div>

        <div className="space-y-2">
          <Label htmlFor="reconcile-file" className="text-[12px]">
            Anexo {needsFile ? "(obrigatório para dispensar documento oficial)" : "(opcional)"}
          </Label>
          <Input
            id="reconcile-file"
            data-reconcile-file
            type="file"
            accept="application/pdf,image/jpeg,image/png,image/webp"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
          {file && (
            <p className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <Paperclip className="size-3" /> {file.name}
            </p>
          )}
        </div>

        {problem && (reason.trim().length > 0 || source) && (
          <p data-reconcile-problem className="text-[11.5px] text-muted-foreground">
            {smartflowErrorMessage(problem)}
          </p>
        )}
        <DialogError message={error} />
      </div>
    </Modal>
  );
}
