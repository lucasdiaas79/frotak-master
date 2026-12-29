import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Modal } from "@/components/Modal";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { formatAccessKey } from "@/modules/smartflow-docs/domain/documents";
import {
  NFE_KEY_PROBLEM_TEXT,
  NFE_REASON_MAX,
  NFE_REASON_MIN,
  nfeKeyProblem,
  nfeReasonProblem,
  nfeTitle,
  nfeWarnings,
  normalizeNfeKey,
  type NfeRecord,
} from "@/modules/smartflow-docs/domain/nfe";

/** Aprovar: com avisos, o conferente confirma que leu (a confirmacao vai para o historico). */
export function ApproveNfeDialog({
  record,
  onOpenChange,
  onConfirm,
}: {
  record: NfeRecord | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: (input: { note: string; confirmWarnings: boolean }) => Promise<boolean>;
}) {
  const [note, setNote] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const warnings = record ? nfeWarnings(record) : [];

  useEffect(() => {
    setNote("");
    setConfirmed(false);
  }, [record?.id]);

  const blocked = warnings.length > 0 && !confirmed;

  async function submit() {
    if (blocked) return;
    setSaving(true);
    const done = await onConfirm({ note, confirmWarnings: warnings.length > 0 && confirmed });
    setSaving(false);
    if (done) onOpenChange(false);
  }

  return (
    <Modal
      open={!!record}
      onOpenChange={(value) => !saving && onOpenChange(value)}
      title={record ? `Aprovar ${nfeTitle(record)}` : "Aprovar NF-e"}
      description="A NF-e aprovada entra no CT-e. Quem aprovou e quando ficam no histórico."
      size="md"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancelar
          </Button>
          <Button
            data-nfe-dialog-confirm="approve"
            onClick={() => void submit()}
            disabled={saving || blocked}
          >
            {saving ? "Aprovando..." : "Aprovar NF-e"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {warnings.length > 0 && (
          <div className="space-y-3 rounded-2xl border border-warning/30 bg-warning/10 p-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
              <ul className="space-y-1 text-[12px] leading-relaxed text-foreground">
                {warnings.map((warning) => (
                  <li key={warning.code} data-nfe-warning={warning.code}>
                    {warning.message}
                  </li>
                ))}
              </ul>
            </div>
            <Label
              htmlFor="nfe-confirm-warnings"
              className="flex cursor-pointer items-start gap-2.5 text-[12px] font-semibold"
            >
              <Checkbox
                id="nfe-confirm-warnings"
                data-nfe-confirm-warnings
                checked={confirmed}
                onCheckedChange={(value) => setConfirmed(value === true)}
                className="mt-0.5"
              />
              Conferi {warnings.length === 1 ? "o aviso" : "os avisos"} e aprovo mesmo assim.
            </Label>
          </div>
        )}
        <div className="space-y-2">
          <Label htmlFor="nfe-approve-note" className="text-[12px]">
            Observação (opcional)
          </Label>
          <Textarea
            id="nfe-approve-note"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Ex.: destinatário confirmado por telefone"
            rows={2}
            maxLength={NFE_REASON_MAX}
          />
        </div>
      </div>
    </Modal>
  );
}

/** Reprovar ou remover: o motivo e obrigatorio e vai para o historico (demanda 09, D40, D41). */
export function NfeReasonDialog({
  record,
  mode,
  onOpenChange,
  onConfirm,
}: {
  record: NfeRecord | null;
  mode: "reject" | "remove";
  onOpenChange: (open: boolean) => void;
  onConfirm: (reason: string) => Promise<boolean>;
}) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const length = reason.trim().length;
  const problem = nfeReasonProblem(reason);
  const reject = mode === "reject";

  useEffect(() => {
    setReason("");
  }, [record?.id, mode]);

  async function submit() {
    if (problem) return;
    setSaving(true);
    const done = await onConfirm(reason.trim());
    setSaving(false);
    if (done) onOpenChange(false);
  }

  const title = record ? nfeTitle(record) : "NF-e";
  return (
    <Modal
      open={!!record}
      onOpenChange={(value) => !saving && onOpenChange(value)}
      title={reject ? `Reprovar ${title}` : `Remover ${title} do frete`}
      description={
        reject
          ? "A NF-e reprovada não entra no CT-e. O motorista ou o operador envia outra versão, e a reprovada fica no histórico."
          : "Use quando a NF-e foi anexada por engano. O arquivo e o histórico ficam guardados."
      }
      size="sm"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancelar
          </Button>
          <Button
            variant={reject ? "destructive" : "default"}
            data-nfe-dialog-confirm={mode}
            onClick={() => void submit()}
            disabled={saving || !!problem}
          >
            {saving ? "Salvando..." : reject ? "Reprovar NF-e" : "Remover do frete"}
          </Button>
        </div>
      }
    >
      <div className="space-y-2">
        <Label htmlFor="nfe-reason" className="text-[12px]">
          Motivo
        </Label>
        <Textarea
          id="nfe-reason"
          data-nfe-reason
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder={
            reject
              ? "Ex.: valor da nota diferente do pedido"
              : "Ex.: nota de outro frete do mesmo cliente"
          }
          rows={3}
          maxLength={NFE_REASON_MAX}
        />
        <p
          className={cn(
            "text-[11px]",
            length >= NFE_REASON_MIN ? "text-muted-foreground" : "text-warning",
          )}
        >
          {length >= NFE_REASON_MIN
            ? "O motivo fica registrado no histórico do frete."
            : `Mínimo de ${NFE_REASON_MIN} caracteres (${length}/${NFE_REASON_MIN}).`}
        </p>
      </div>
    </Modal>
  );
}

/** PDF ou foto: a chave e digitada pelo conferente e conferida pelo digito (demanda 08). */
export function NfeKeyDialog({
  record,
  onOpenChange,
  onConfirm,
}: {
  record: NfeRecord | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: (key: string) => Promise<boolean>;
}) {
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const key = normalizeNfeKey(value);
  const problem = key ? nfeKeyProblem(key) : "vazia";

  useEffect(() => {
    setValue(record?.accessKey ?? "");
  }, [record?.id, record?.accessKey]);

  async function submit() {
    if (problem) return;
    setSaving(true);
    const done = await onConfirm(key);
    setSaving(false);
    if (done) onOpenChange(false);
  }

  return (
    <Modal
      open={!!record}
      onOpenChange={(next) => !saving && onOpenChange(next)}
      title="Chave de acesso da NF-e"
      description="Digite os 44 caracteres da chave impressa no DANFE. O último é o dígito verificador."
      size="md"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancelar
          </Button>
          <Button
            data-nfe-dialog-confirm="key"
            onClick={() => void submit()}
            disabled={saving || !!problem}
          >
            {saving ? "Salvando..." : "Salvar chave"}
          </Button>
        </div>
      }
    >
      <div className="space-y-2">
        <Label htmlFor="nfe-key" className="text-[12px]">
          Chave de acesso
        </Label>
        <Input
          id="nfe-key"
          data-nfe-key-input
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="0000 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000"
          className="font-mono"
          autoComplete="off"
          inputMode="text"
          maxLength={60}
        />
        <p
          className={cn(
            "text-[11px]",
            problem && key ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {key && problem
            ? NFE_KEY_PROBLEM_TEXT[problem]
            : key
              ? formatAccessKey(key)
              : `${key.length}/44 caracteres`}
        </p>
      </div>
    </Modal>
  );
}
