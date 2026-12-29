import { useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ExternalLink,
  FileText,
  KeyRound,
  Loader2,
  Lock,
  Paperclip,
  RefreshCw,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import {
  approveSmartflowNfe,
  attachSmartflowNfe,
  getSmartflowNfes,
  informSmartflowNfeKey,
  openSmartflowNfeFile,
  rejectSmartflowNfe,
  removeSmartflowNfe,
} from "@/modules/smartflow-docs/container";
import { formatAccessKey } from "@/modules/smartflow-docs/domain/documents";
import {
  FREIGHT_MODE_LABEL,
  NFE_ACCEPT,
  NFE_FILE_SOURCE_LABEL,
  NFE_KEY_PROBLEM_TEXT,
  classifyNfeFile,
  nfeActions,
  nfeErrors,
  nfeKeyProblem,
  nfeStatusLabel,
  nfeStatusTone,
  nfeSummary,
  nfeTitle,
  nfeWarnings,
  normalizeNfeKey,
  partyLine,
  sortNfeRecords,
  type NfeList,
  type NfeRecord,
} from "@/modules/smartflow-docs/domain/nfe";
import {
  ApproveNfeDialog,
  NfeKeyDialog,
  NfeReasonDialog,
} from "@/modules/smartflow-docs/ui/NfeDialogs";
import { DOC_TONE_CLASS, DOC_TONE_DOT } from "@/modules/smartflow-docs/ui/tone";
import { useSmartflowLive } from "@/modules/smartflow-docs/ui/useSmartflowLive";

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const weight = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 3 });
const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });
const dateOnly = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short" });

function formatDate(value: string | null | undefined, withTime = true) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return (withTime ? dateTime : dateOnly).format(date);
}

const FORMAT_LABEL: Record<NfeRecord["format"], string> = {
  xml: "XML",
  pdf: "PDF",
  imagem: "Foto",
  arquivo: "Arquivo",
};

interface UploadState {
  replaces: NfeRecord | null;
  file: File | null;
  key: string;
  sending: boolean;
  error: string | null;
}

/**
 * NF-e do frete (demandas 08 e 09): anexar XML, PDF ou foto, conferir, aprovar ou reprovar com
 * motivo, reenviar mantendo a versao anterior no historico e remover o que foi anexado por engano.
 */
export function SmartflowNfeSection({
  freightId,
  tenantId,
  canPrepare,
}: {
  freightId: string;
  tenantId: string;
  canPrepare: boolean;
}) {
  const live = useSmartflowLive<NfeList>(freightId, tenantId, true, getSmartflowNfes);
  const [upload, setUpload] = useState<UploadState | null>(null);
  const [approving, setApproving] = useState<NfeRecord | null>(null);
  const [reasonFor, setReasonFor] = useState<{
    record: NfeRecord;
    mode: "reject" | "remove";
  } | null>(null);
  const [keyFor, setKeyFor] = useState<NfeRecord | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement | null>(null);

  const list = live.data;
  const sorted = useMemo(() => (list ? sortNfeRecords(list.documents) : []), [list]);
  const current = sorted.filter(
    (record) => record.live || (record.status === "reprovada" && !record.replacedById),
  );
  const history = sorted.filter((record) => !current.includes(record));
  const summary = useMemo(() => nfeSummary(list?.documents ?? []), [list]);
  const canAttach = canPrepare && !!list?.active && !list.locked;

  function startUpload(replaces: NfeRecord | null) {
    setUpload({ replaces, file: null, key: "", sending: false, error: null });
    window.setTimeout(() => fileInput.current?.click(), 0);
  }

  function chooseFile(file: File | null) {
    if (!file) return;
    const check = classifyNfeFile(file);
    setUpload((state) => ({
      replaces: state?.replaces ?? null,
      file,
      key: state?.key ?? "",
      sending: false,
      error: check.ok ? null : check.message,
    }));
  }

  async function send() {
    if (!upload?.file) return;
    setUpload({ ...upload, sending: true, error: null });
    const result = await attachSmartflowNfe({
      tenantId,
      freightId,
      file: upload.file,
      accessKey: upload.key || null,
      replaces: upload.replaces?.id ?? null,
    });
    if (!result.ok) {
      setUpload((state) => (state ? { ...state, sending: false, error: result.message } : state));
      return;
    }
    const errors = result.value.checks.filter((check) => check.level === "erro").length;
    const warnings = result.value.checks.filter((check) => check.level === "aviso").length;
    toast.success(upload.replaces ? "Nova versão enviada para conferência" : "NF-e anexada", {
      description:
        errors > 0
          ? "Falta a chave de acesso para aprovar."
          : warnings > 0
            ? `${warnings} ${warnings === 1 ? "aviso" : "avisos"} para conferir antes de aprovar.`
            : "Pronta para conferência.",
    });
    setUpload(null);
    live.reload();
  }

  async function act<T>(
    action: Promise<{ ok: true; value: T } | { ok: false; message: string }>,
    success: string,
    failure: string,
  ) {
    const result = await action;
    if (!result.ok) {
      toast.error(failure, { description: result.message });
      live.reload();
      return false;
    }
    toast.success(success);
    live.reload();
    return true;
  }

  async function openFile(record: NfeRecord) {
    if (!record.file) return;
    const result = await openSmartflowNfeFile(record.file);
    if (!result.ok) {
      toast.error("Não foi possível abrir o arquivo", { description: result.message });
      return;
    }
    window.open(result.value, "_blank", "noopener,noreferrer");
  }

  return (
    <div id="smartflow-nfe" data-smartflow-nfe-section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <FileText className="size-4 text-primary" />
          <h3 className="text-[13px] font-bold text-foreground">Notas fiscais</h3>
          {list && (
            <span className="text-[11px] text-muted-foreground" data-nfe-summary>
              {summary.live === 0
                ? "nenhuma em uso"
                : [
                    summary.approved
                      ? `${summary.approved} ${summary.approved === 1 ? "aprovada" : "aprovadas"}`
                      : null,
                    summary.reviewing ? `${summary.reviewing} em conferência` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
              {summary.rejected
                ? ` · ${summary.rejected} ${summary.rejected === 1 ? "reprovada" : "reprovadas"}`
                : ""}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            variant="ghost"
            size="sm"
            onClick={live.reload}
            aria-label="Atualizar notas fiscais"
            disabled={live.loading}
          >
            <RefreshCw className={cn("size-3.5", live.loading && "animate-spin")} />
          </Button>
          {canAttach && (
            <Button size="sm" data-nfe-attach onClick={() => startUpload(null)}>
              <Paperclip className="size-3.5" /> Anexar NF-e
            </Button>
          )}
        </div>
      </div>

      <input
        ref={fileInput}
        type="file"
        accept={NFE_ACCEPT}
        className="hidden"
        data-nfe-file-input
        onChange={(event) => {
          chooseFile(event.target.files?.[0] ?? null);
          event.target.value = "";
        }}
      />

      {live.error && !list && (
        <p className="rounded-2xl border border-destructive/25 bg-destructive/10 p-3 text-[12px] text-destructive">
          Não foi possível carregar as notas fiscais: {live.error}
        </p>
      )}
      {!list && !live.error && (
        <p className="inline-flex items-center gap-2 text-[12px] text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" /> Carregando as notas fiscais...
        </p>
      )}

      {list?.locked && (
        <p
          data-nfe-locked
          className="flex items-start gap-2 rounded-2xl border border-border bg-muted/40 px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground"
        >
          <Lock className="mt-0.5 size-3.5 shrink-0" />O CT-e ou o MDF-e deste frete já foi enviado.
          As NF-e ficam como estão; para mudar, cancele o documento primeiro.
        </p>
      )}
      {list && !list.active && (
        <p className="rounded-2xl border border-border bg-muted/40 px-3 py-2 text-[11.5px] text-muted-foreground">
          Frete encerrado: as notas fiscais ficam só para consulta.
        </p>
      )}

      {upload && (
        <UploadPanel
          state={upload}
          onPick={() => fileInput.current?.click()}
          onDropFile={chooseFile}
          onKey={(key) => setUpload({ ...upload, key })}
          onCancel={() => setUpload(null)}
          onSend={() => void send()}
        />
      )}

      {list && current.length === 0 && !upload && (
        <div className="rounded-2xl border border-dashed border-border bg-surface-2/30 p-4 text-center">
          <p className="text-[12px] text-muted-foreground">
            Nenhuma NF-e anexada. O motorista envia pelo app, ou anexe aqui o XML, o PDF do DANFE ou
            uma foto.
          </p>
        </div>
      )}

      <div className="space-y-2">
        {current.map((record) => (
          <NfeCard
            key={record.id}
            record={record}
            actions={nfeActions(record, {
              canPrepare,
              locked: !!list?.locked,
              active: !!list?.active,
            })}
            onApprove={() => setApproving(record)}
            onReject={() => setReasonFor({ record, mode: "reject" })}
            onRemove={() => setReasonFor({ record, mode: "remove" })}
            onKey={() => setKeyFor(record)}
            onResend={() => startUpload(record)}
            onOpenFile={() => void openFile(record)}
          />
        ))}
      </div>

      {history.length > 0 && (
        <div className="rounded-2xl border border-border bg-surface-2/30">
          <Button
            variant="ghost"
            size="sm"
            className="h-auto w-full flex-wrap justify-start gap-x-2 gap-y-0.5 whitespace-normal px-3 py-2 text-left"
            aria-expanded={historyOpen}
            data-nfe-history-toggle
            onClick={() => setHistoryOpen((open) => !open)}
          >
            <ChevronDown className={cn("size-3.5 transition", historyOpen ? "" : "-rotate-90")} />
            <span className="text-[12px] font-bold text-foreground">Versões anteriores</span>
            <span className="text-[11px] font-normal text-muted-foreground">
              {history.length === 1
                ? "1 versão substituída ou removida"
                : `${history.length} versões substituídas ou removidas`}
            </span>
          </Button>
          {historyOpen && (
            <div className="space-y-2 border-t border-border p-2">
              {history.map((record) => (
                <NfeCard
                  key={record.id}
                  record={record}
                  actions={nfeActions(record, { canPrepare: false, locked: true, active: false })}
                  onOpenFile={() => void openFile(record)}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {!canPrepare && current.some((record) => record.live && record.status !== "aprovada") && (
        <p className="text-[11.5px] text-muted-foreground">
          Seu perfil só consulta. Peça a quem confere os documentos para aprovar as notas.
        </p>
      )}

      <ApproveNfeDialog
        record={approving}
        onOpenChange={(open) => !open && setApproving(null)}
        onConfirm={({ note, confirmWarnings }) =>
          act(
            approveSmartflowNfe({
              documentId: approving!.id,
              expectedStatus: approving!.status,
              note,
              confirmWarnings,
            }),
            "NF-e aprovada",
            "Não foi possível aprovar",
          )
        }
      />
      <NfeReasonDialog
        record={reasonFor?.record ?? null}
        mode={reasonFor?.mode ?? "reject"}
        onOpenChange={(open) => !open && setReasonFor(null)}
        onConfirm={(reason) =>
          reasonFor!.mode === "reject"
            ? act(
                rejectSmartflowNfe({
                  documentId: reasonFor!.record.id,
                  expectedStatus: reasonFor!.record.status,
                  reason,
                }),
                "NF-e reprovada",
                "Não foi possível reprovar",
              )
            : act(
                removeSmartflowNfe({ documentId: reasonFor!.record.id, reason }),
                "NF-e removida do frete",
                "Não foi possível remover",
              )
        }
      />
      <NfeKeyDialog
        record={keyFor}
        onOpenChange={(open) => !open && setKeyFor(null)}
        onConfirm={(key) =>
          act(
            informSmartflowNfeKey({ documentId: keyFor!.id, accessKey: key }),
            "Chave da NF-e salva",
            "Não foi possível salvar a chave",
          )
        }
      />
    </div>
  );
}

function UploadPanel({
  state,
  onPick,
  onDropFile,
  onKey,
  onCancel,
  onSend,
}: {
  state: UploadState;
  onPick: () => void;
  onDropFile: (file: File | null) => void;
  onKey: (key: string) => void;
  onCancel: () => void;
  onSend: () => void;
}) {
  const [dragging, setDragging] = useState(false);
  const check = state.file ? classifyNfeFile(state.file) : null;
  const needsKey = check?.ok && check.format !== "xml";
  const key = normalizeNfeKey(state.key);
  const keyProblem = key ? nfeKeyProblem(key) : null;
  const canSend = !!state.file && !!check?.ok && !keyProblem && !state.sending;

  return (
    <div
      data-nfe-upload
      className={cn(
        "space-y-3 rounded-2xl border bg-surface-2/45 p-3",
        dragging ? "border-primary/60 bg-primary/5" : "border-primary/30",
      )}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        onDropFile(event.dataTransfer.files?.[0] ?? null);
      }}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[12.5px] font-bold text-foreground">
            {state.replaces ? `Nova versão de ${nfeTitle(state.replaces)}` : "Anexar NF-e"}
          </p>
          <p className="text-[11.5px] leading-relaxed text-muted-foreground">
            XML da NF-e autorizada (recomendado), PDF do DANFE ou foto. O arquivo original fica
            guardado.
            {state.replaces ? " A versão anterior continua no histórico." : ""}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={onPick} disabled={state.sending}>
          <Upload className="size-3.5" /> {state.file ? "Trocar arquivo" : "Escolher arquivo"}
        </Button>
      </div>

      {state.file && (
        <p className="flex min-w-0 items-center gap-2 text-[12px] text-foreground" data-nfe-file>
          <Paperclip className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">{state.file.name}</span>
          {check?.ok && (
            <Badge className={cn("px-2 py-0.5 text-[9px]", DOC_TONE_CLASS.muted)}>
              {FORMAT_LABEL[check.format]}
            </Badge>
          )}
        </p>
      )}

      {needsKey && (
        <div className="space-y-1.5">
          <Label htmlFor="nfe-upload-key" className="text-[12px]">
            Chave de acesso (44 caracteres)
          </Label>
          <Input
            id="nfe-upload-key"
            data-nfe-upload-key
            value={state.key}
            onChange={(event) => onKey(event.target.value)}
            placeholder="Pode informar depois; é obrigatória para aprovar"
            className="font-mono"
            autoComplete="off"
            maxLength={60}
          />
          {keyProblem && (
            <p className="text-[11px] text-destructive">{NFE_KEY_PROBLEM_TEXT[keyProblem]}</p>
          )}
        </div>
      )}

      {state.error && (
        <p
          data-nfe-upload-error
          className="flex items-start gap-2 rounded-xl border border-destructive/25 bg-destructive/10 px-3 py-2 text-[12px] text-destructive"
        >
          <XCircle className="mt-0.5 size-3.5 shrink-0" />
          {state.error}
        </p>
      )}

      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={state.sending}>
          Cancelar
        </Button>
        <Button size="sm" data-nfe-send onClick={onSend} disabled={!canSend}>
          {state.sending ? (
            <>
              <Loader2 className="size-3.5 animate-spin" /> Enviando...
            </>
          ) : (
            "Enviar para conferência"
          )}
        </Button>
      </div>
    </div>
  );
}

function NfeCard({
  record,
  actions,
  onApprove,
  onReject,
  onRemove,
  onKey,
  onResend,
  onOpenFile,
}: {
  record: NfeRecord;
  actions: ReturnType<typeof nfeActions>;
  onApprove?: () => void;
  onReject?: () => void;
  onRemove?: () => void;
  onKey?: () => void;
  onResend?: () => void;
  onOpenFile: () => void;
}) {
  const tone = nfeStatusTone(record);
  const data = record.nfe;
  const errors = nfeErrors(record);
  const warnings = nfeWarnings(record);
  const key = formatAccessKey(record.accessKey);
  const facts = [
    data?.totals?.value ? `Valor ${money.format(data.totals.value)}` : null,
    data?.volumes?.grossKg ? `Peso bruto ${weight.format(data.volumes.grossKg)} kg` : null,
    formatDate(record.issuedAt, false) ? `Emitida em ${formatDate(record.issuedAt, false)}` : null,
    data?.freightMode ? `Frete: ${FREIGHT_MODE_LABEL[data.freightMode] ?? data.freightMode}` : null,
  ].filter(Boolean);
  const emitter = partyLine(data?.emitter);
  const recipient = partyLine(data?.recipient);
  const reviewed = formatDate(record.reviewedAt);
  const created = formatDate(record.createdAt);
  const source = record.file?.source ? NFE_FILE_SOURCE_LABEL[record.file.source] : null;

  return (
    <div
      data-nfe-id={record.id}
      data-nfe-status={record.status}
      data-nfe-replaced={record.replacedById ? "true" : "false"}
      className={cn(
        "min-w-0 rounded-2xl border bg-surface-2/45 p-3",
        tone === "danger"
          ? "border-destructive/30"
          : tone === "success"
            ? "border-success/25"
            : "border-border",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn("size-2 rounded-full", DOC_TONE_DOT[tone])} />
            <strong className="text-[13px] font-bold text-foreground">{nfeTitle(record)}</strong>
            <Badge className={cn("px-2 py-0.5 text-[9px]", DOC_TONE_CLASS[tone])}>
              {nfeStatusLabel(record)}
            </Badge>
            <Badge className={cn("px-2 py-0.5 text-[9px]", DOC_TONE_CLASS.muted)}>
              {FORMAT_LABEL[record.format]}
            </Badge>
            {record.environment === "homologacao" && (
              <Badge className={cn("px-2 py-0.5 text-[9px]", DOC_TONE_CLASS.warning)}>
                Homologação
              </Badge>
            )}
          </div>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {[created ? `Recebida em ${created}` : null, record.createdBy, source]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        {record.file && (
          <Button variant="ghost" size="sm" onClick={onOpenFile} data-nfe-open-file>
            <ExternalLink className="size-3.5" /> Abrir arquivo
          </Button>
        )}
      </div>

      <div className="mt-2 space-y-0.5 text-[11.5px] leading-relaxed text-muted-foreground">
        {emitter && (
          <p className="break-words sm:truncate" title={emitter}>
            <span className="font-semibold text-foreground/80">Emitente:</span> {emitter}
          </p>
        )}
        {recipient && (
          <p className="break-words sm:truncate" title={recipient}>
            <span className="font-semibold text-foreground/80">Destinatário:</span> {recipient}
          </p>
        )}
        {facts.length > 0 && <p>{facts.join(" · ")}</p>}
        {key ? (
          <p
            className="break-words font-mono text-[10.5px]"
            data-nfe-key
            title={record.accessKey ?? undefined}
          >
            {key}
          </p>
        ) : (
          <p className="text-[11px] text-warning">Sem chave de acesso.</p>
        )}
        {record.protocol && <p>Protocolo {record.protocol}</p>}
      </div>

      {(errors.length > 0 || warnings.length > 0) && (
        <ul className="mt-2 space-y-1">
          {errors.map((check) => (
            <li
              key={check.code}
              data-nfe-check={check.code}
              data-level="erro"
              className="flex items-start gap-2 rounded-xl border border-destructive/25 bg-destructive/10 px-2.5 py-1.5 text-[11.5px] text-destructive"
            >
              <XCircle className="mt-0.5 size-3.5 shrink-0" />
              {check.message}
            </li>
          ))}
          {warnings.map((check) => (
            <li
              key={check.code}
              data-nfe-check={check.code}
              data-level="aviso"
              className="flex items-start gap-2 rounded-xl border border-warning/30 bg-warning/10 px-2.5 py-1.5 text-[11.5px] text-foreground"
            >
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
              {check.message}
            </li>
          ))}
        </ul>
      )}

      {(record.status === "aprovada" ||
        record.status === "reprovada" ||
        record.status === "cancelada") &&
        (reviewed || record.reviewReason) && (
          <div
            data-nfe-review
            className={cn(
              "mt-2 rounded-xl border px-2.5 py-1.5 text-[11.5px] leading-relaxed",
              record.status === "reprovada"
                ? "border-destructive/25 bg-destructive/10 text-destructive"
                : "border-border bg-muted/40 text-muted-foreground",
            )}
          >
            <p>
              {record.status === "aprovada"
                ? "Aprovada"
                : record.status === "reprovada"
                  ? "Reprovada"
                  : "Removida"}
              {record.reviewedBy ? ` por ${record.reviewedBy}` : ""}
              {reviewed ? ` em ${reviewed}` : ""}.
            </p>
            {record.reviewReason && (
              <p>
                {record.status === "aprovada" ? "Observação" : "Motivo"}: {record.reviewReason}
              </p>
            )}
            {record.status === "aprovada" && record.confirmedWarnings.length > 0 && (
              <p>
                Avisos confirmados:{" "}
                {record.confirmedWarnings.map((warning) => warning.replace(/\.$/, "")).join("; ")}.
              </p>
            )}
          </div>
        )}

      {(actions.approve ||
        actions.reject ||
        actions.setKey ||
        actions.resend ||
        actions.remove) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {actions.approve && (
            <Button size="sm" data-nfe-action="approve" onClick={onApprove}>
              Aprovar
            </Button>
          )}
          {actions.setKey && (
            <Button variant="outline" size="sm" data-nfe-action="key" onClick={onKey}>
              <KeyRound className="size-3.5" />{" "}
              {record.accessKey ? "Trocar chave" : "Informar chave"}
            </Button>
          )}
          {actions.reject && (
            <Button variant="outline" size="sm" data-nfe-action="reject" onClick={onReject}>
              Reprovar
            </Button>
          )}
          {actions.resend && (
            <Button variant="outline" size="sm" data-nfe-action="resend" onClick={onResend}>
              <Upload className="size-3.5" /> Enviar nova versão
            </Button>
          )}
          {actions.remove && (
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive hover:text-destructive"
              data-nfe-action="remove"
              onClick={onRemove}
            >
              <Trash2 className="size-3.5" /> Remover do frete
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
