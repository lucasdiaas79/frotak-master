import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  FileCog,
  Loader2,
  Lock,
  Pencil,
  RotateCcw,
} from "lucide-react";
import { toast } from "sonner";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import type { DraftView } from "@/modules/smartflow-docs/application/nfe";
import {
  getSmartflowDocumentDrafts,
  saveSmartflowDraftField,
} from "@/modules/smartflow-docs/container";
import {
  DRAFT_DOC_LABEL,
  DRAFT_ORIGIN_LABEL,
  draftInputText,
  formatDraftValue,
  isEmptyDraftValue,
  parseDraftInput,
  type DraftDocType,
  type DraftOrigin,
  type MunicipalityValue,
  type ResolvedDraftField,
} from "@/modules/smartflow-docs/domain/documentDraft";
import { UFS } from "@/modules/smartflow-docs/domain/fiscal";
import type { DocTone } from "@/modules/smartflow-docs/domain/microstatus";
import { MunicipalityPicker } from "@/modules/smartflow-docs/ui/MunicipalityPicker";
import { DOC_TONE_CLASS } from "@/modules/smartflow-docs/ui/tone";
import { useSmartflowLive } from "@/modules/smartflow-docs/ui/useSmartflowLive";

const ORIGIN_TONE: Record<DraftOrigin, DocTone> = {
  auto: "muted",
  manual: "info",
  override: "warning",
};

const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });

function formatDate(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : dateTime.format(date);
}

/** Pedido de outra secao (pendencia do CT-e): abre a aba, o grupo e o editor do campo. */
export interface DraftFocusRequest {
  docType: DraftDocType;
  field: string;
  nonce: number;
}

/**
 * Dados do CT-e, do CIOT e do MDF-e antes da emissao (demanda 10, D43): cada campo vem automatico
 * da operacao e dos cadastros; o operador digita o que falta ou troca o que veio. A troca vale so
 * para este frete, fica marcada como alterada e vai para o historico; o cadastro mestre nao muda.
 */
export function SmartflowDraftSection({
  freightId,
  tenantId,
  canPrepare,
  focusRequest = null,
}: {
  freightId: string;
  tenantId: string;
  canPrepare: boolean;
  focusRequest?: DraftFocusRequest | null;
}) {
  const live = useSmartflowLive(freightId, tenantId, true, getSmartflowDocumentDrafts);
  const [tab, setTab] = useState<DraftDocType>("cte");
  const views = live.data?.views ?? [];

  useEffect(() => {
    if (focusRequest) setTab(focusRequest.docType);
  }, [focusRequest]);

  return (
    <div id="smartflow-drafts" data-smartflow-drafts className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FileCog className="size-4 text-primary" />
          <h3 className="text-[13px] font-bold text-foreground">Dados dos documentos</h3>
        </div>
      </div>
      <p className="text-[11.5px] leading-relaxed text-muted-foreground">
        Os valores automáticos vêm da operação, dos cadastros e das NF-e aprovadas. O que você
        alterar aqui vale só para este frete; o cadastro não muda.
      </p>

      {live.error && !live.data && (
        <p className="rounded-2xl border border-destructive/25 bg-destructive/10 p-3 text-[12px] text-destructive">
          Não foi possível carregar os dados dos documentos: {live.error}
        </p>
      )}
      {!live.data && !live.error && (
        <p className="inline-flex items-center gap-2 text-[12px] text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" /> Montando os dados dos documentos...
        </p>
      )}

      {views.length > 0 && (
        <Tabs value={tab} onValueChange={(value) => setTab(value as DraftDocType)}>
          <TabsList aria-label="Documento">
            {views.map((view) => (
              <TabsTrigger
                key={view.docType}
                value={view.docType}
                data-draft-tab={view.docType}
                className="gap-1.5 text-[12px]"
              >
                {DRAFT_DOC_LABEL[view.docType]}
                {view.available && view.draft.counts.missing + view.draft.counts.invalid > 0 && (
                  <span className="rounded-full bg-warning/15 px-1.5 text-[10px] font-medium tabular-nums text-warning">
                    {view.draft.counts.missing + view.draft.counts.invalid}
                  </span>
                )}
              </TabsTrigger>
            ))}
          </TabsList>
          {views.map((view) => (
            <TabsContent key={view.docType} value={view.docType} className="mt-3">
              <DraftPanel
                view={view}
                freightId={freightId}
                canEdit={canPrepare && view.editable && !!live.data?.context.operation.active}
                closed={!live.data?.context.operation.active}
                onSaved={live.reload}
                focusRequest={focusRequest?.docType === view.docType ? focusRequest : null}
              />
            </TabsContent>
          ))}
        </Tabs>
      )}
    </div>
  );
}

function DraftPanel({
  view,
  freightId,
  canEdit,
  closed,
  onSaved,
  focusRequest,
}: {
  view: DraftView;
  freightId: string;
  canEdit: boolean;
  closed: boolean;
  onSaved: () => void;
  focusRequest: DraftFocusRequest | null;
}) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const handledFocus = useRef<number | null>(null);

  useEffect(() => {
    if (!focusRequest || handledFocus.current === focusRequest.nonce || !view.available) return;
    const field = view.draft.fields.find((item) => item.spec.key === focusRequest.field);
    if (!field) return;
    handledFocus.current = focusRequest.nonce;
    setExpanded((current) => ({ ...current, [`${view.docType}:${field.spec.group}`]: true }));
    if (canEdit && field.spec.editable) setEditing(field.spec.key);
    const timer = window.setTimeout(() => {
      const target = document.querySelector(
        `[data-draft-panel="${view.docType}"] [data-draft-field="${CSS.escape(field.spec.key)}"]`,
      );
      target?.scrollIntoView({ behavior: "smooth", block: "center" });
      target?.querySelector<HTMLElement>("input, textarea, button[role='combobox']")?.focus();
    }, 80);
    return () => window.clearTimeout(timer);
  }, [focusRequest, view, canEdit]);
  const groups = useMemo(() => {
    // Campos ja resolvidos e na ordem do catalogo, separados pela secao.
    const map = new Map<string, ResolvedDraftField[]>();
    for (const field of view.draft.fields) {
      const list = map.get(field.spec.group) ?? [];
      list.push(field);
      map.set(field.spec.group, list);
    }
    return map;
  }, [view]);

  if (!view.available) {
    return (
      <p
        data-draft-unavailable={view.docType}
        className="rounded-2xl border border-border bg-muted/40 px-3 py-2 text-[12px] leading-relaxed text-muted-foreground"
      >
        {view.unavailableReason}
      </p>
    );
  }

  const counts = view.draft.counts;
  return (
    <div data-draft-panel={view.docType} className="space-y-3">
      {!view.editable && (
        <p
          data-draft-locked={view.docType}
          className="flex items-start gap-2 rounded-2xl border border-border bg-muted/40 px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground"
        >
          <Lock className="mt-0.5 size-3.5 shrink-0" />O {DRAFT_DOC_LABEL[view.docType]} já foi
          enviado. Os dados ficam como foram emitidos.
        </p>
      )}
      {closed && view.editable && (
        <p className="rounded-2xl border border-border bg-muted/40 px-3 py-2 text-[11.5px] text-muted-foreground">
          Frete encerrado: os dados ficam só para consulta.
        </p>
      )}
      <p className="text-[11.5px] text-muted-foreground" data-draft-counts={view.docType}>
        {[
          `${counts.auto} automáticos`,
          counts.override ? `${counts.override} alterados` : null,
          counts.manual ? `${counts.manual} digitados` : null,
          counts.missing ? `${counts.missing} faltando` : null,
          counts.invalid ? `${counts.invalid} inválidos` : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>

      <div className="space-y-2">
        {view.groups.map((group) => {
          const fields = groups.get(group.id) ?? [];
          if (fields.length === 0) return null;
          const attention = fields.filter((field) => field.missing || field.problem).length;
          const changed = fields.filter((field) => field.origin !== "auto").length;
          const key = `${view.docType}:${group.id}`;
          const open = expanded[key] ?? (attention > 0 || changed > 0);
          return (
            <div
              key={group.id}
              data-draft-group={group.id}
              className={cn(
                "rounded-2xl border bg-surface-2/45",
                attention > 0 ? "border-warning/35" : "border-border",
              )}
            >
              <Button
                variant="ghost"
                size="sm"
                className="h-auto w-full justify-start gap-2 px-3 py-2 text-left"
                aria-expanded={open}
                onClick={() => setExpanded((current) => ({ ...current, [key]: !open }))}
              >
                <ChevronDown
                  className={cn("size-3.5 shrink-0 transition", open ? "" : "-rotate-90")}
                />
                <span className="truncate text-[12.5px] font-bold text-foreground">
                  {group.label}
                </span>
                <span className="shrink-0 text-[11px] font-normal text-muted-foreground">
                  {[
                    attention
                      ? `${attention} ${attention === 1 ? "pendência" : "pendências"}`
                      : null,
                    changed ? `${changed} ${changed === 1 ? "alterado" : "alterados"}` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ") || `${fields.length} ${fields.length === 1 ? "campo" : "campos"}`}
                </span>
              </Button>
              {open && (
                <div className="border-t border-border px-3 py-2">
                  {group.description && (
                    <p className="pb-1 text-[11px] text-muted-foreground">{group.description}</p>
                  )}
                  <ul className="divide-y divide-border/60">
                    {fields.map((field) => (
                      <DraftFieldRow
                        key={field.spec.key}
                        field={field}
                        docType={view.docType}
                        freightId={freightId}
                        canEdit={canEdit && field.spec.editable}
                        editing={editing === field.spec.key}
                        onEdit={() => setEditing(field.spec.key)}
                        onClose={() => setEditing(null)}
                        onSaved={onSaved}
                      />
                    ))}
                  </ul>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function DraftFieldRow({
  field,
  docType,
  freightId,
  canEdit,
  editing,
  onEdit,
  onClose,
  onSaved,
}: {
  field: ResolvedDraftField;
  docType: DraftDocType;
  freightId: string;
  canEdit: boolean;
  editing: boolean;
  onEdit: () => void;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const spec = field.spec;
  const display = formatDraftValue(spec, field.value);
  const changedAt = formatDate(field.entry?.at);

  async function save(next: ResolvedDraftField["value"]) {
    setSaving(true);
    const result = await saveSmartflowDraftField({ freightId, docType, field, next });
    setSaving(false);
    if (!result.ok) {
      toast.error("Não foi possível salvar", { description: result.message });
      return;
    }
    if (result.value.changed) {
      toast.success(
        result.value.restored ? "Valor automático de volta" : "Campo alterado neste frete",
        {
          description: spec.label,
        },
      );
    }
    onClose();
    onSaved();
  }

  return (
    <li
      data-draft-field={spec.key}
      data-origin={field.origin}
      data-missing={field.missing ? "true" : "false"}
      className="py-2"
    >
      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-[12px] font-semibold text-foreground">
              {spec.label}
              {spec.required ? " *" : ""}
            </span>
            {(field.origin !== "auto" || !isEmptyDraftValue(field.value)) && (
              <span
                data-draft-origin={field.origin}
                className={cn(
                  "rounded-full border px-1.5 text-[9px] font-bold uppercase tracking-wide",
                  DOC_TONE_CLASS[ORIGIN_TONE[field.origin]],
                )}
              >
                {DRAFT_ORIGIN_LABEL[field.origin]}
              </span>
            )}
            {!spec.editable && (
              <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
                <Lock className="size-3" /> não muda aqui
              </span>
            )}
          </div>
          {!editing && (
            <p
              data-draft-value={spec.key}
              className={cn(
                "mt-0.5 whitespace-pre-line break-words text-[12.5px]",
                field.missing ? "text-warning" : "text-foreground",
                spec.kind === "keys" && "font-mono text-[11px]",
              )}
            >
              {field.missing ? "Falta preencher" : display}
            </p>
          )}
          {!editing && (
            <p className="mt-0.5 text-[10.5px] leading-relaxed text-muted-foreground">
              {field.origin === "auto"
                ? field.autoSource
                  ? `Origem: ${field.autoSource}`
                  : (spec.hint ?? null)
                : [
                    field.origin === "override"
                      ? `Automático: ${formatDraftValue(spec, field.autoValue)}${field.autoSource ? ` (${field.autoSource})` : ""}`
                      : "Digitado neste frete",
                    field.entry?.byLabel ? `por ${field.entry.byLabel}` : null,
                    changedAt ? `em ${changedAt}` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
            </p>
          )}
          {!editing && field.problem && (
            <p className="mt-0.5 text-[11px] text-destructive">{field.problem}</p>
          )}
          {!editing && field.autoChanged && (
            <p
              data-draft-auto-changed={spec.key}
              className="mt-1 flex items-start gap-1.5 text-[11px] text-warning"
            >
              <AlertTriangle className="mt-0.5 size-3 shrink-0" />O automático mudou depois da
              alteração (agora: {formatDraftValue(spec, field.autoValue)}). Confira qual vale.
            </p>
          )}
        </div>
        {!editing && canEdit && (
          <div className="flex shrink-0 gap-1">
            {field.entry && (
              <Button
                variant="ghost"
                size="sm"
                data-draft-restore={spec.key}
                disabled={saving}
                onClick={() => void save(null)}
              >
                <RotateCcw className="size-3.5" />
                {field.origin === "override" ? "Voltar ao automático" : "Limpar"}
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              data-draft-edit={spec.key}
              disabled={saving}
              onClick={onEdit}
            >
              <Pencil className="size-3.5" /> {field.missing ? "Preencher" : "Alterar"}
            </Button>
          </div>
        )}
      </div>
      {editing && (
        <DraftFieldEditor field={field} saving={saving} onCancel={onClose} onSave={save} />
      )}
    </li>
  );
}

function DraftFieldEditor({
  field,
  saving,
  onCancel,
  onSave,
}: {
  field: ResolvedDraftField;
  saving: boolean;
  onCancel: () => void;
  onSave: (value: ResolvedDraftField["value"]) => Promise<void>;
}) {
  const spec = field.spec;
  const [text, setText] = useState(draftInputText(spec, field.value));
  const [municipality, setMunicipality] = useState<MunicipalityValue | null>(
    field.value && typeof field.value === "object" && !Array.isArray(field.value)
      ? field.value
      : null,
  );
  const [problem, setProblem] = useState<string | null>(null);
  const id = `draft-${spec.key.replace(/\./g, "-")}`;

  function submit() {
    const parsed = parseDraftInput(spec, spec.kind === "municipality" ? municipality : text);
    if (!parsed.ok) {
      setProblem(parsed.problem);
      return;
    }
    setProblem(null);
    void onSave(parsed.value);
  }

  let control: React.ReactNode;
  if (spec.kind === "select" || spec.kind === "uf") {
    const options =
      spec.kind === "uf" ? UFS.map((uf) => ({ value: uf, label: uf })) : (spec.options ?? []);
    control = (
      <Select value={text || undefined} onValueChange={setText}>
        <SelectTrigger id={id} aria-invalid={!!problem} data-draft-input={spec.key}>
          <SelectValue placeholder="Escolha" />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  } else if (spec.kind === "municipality") {
    control = (
      <MunicipalityPicker
        id={id}
        value={municipality?.code ?? ""}
        onChange={() => undefined}
        onSelect={(item) =>
          setMunicipality(item ? { code: item.code, name: item.name, uf: item.uf } : null)
        }
        ufHint={municipality?.uf ?? null}
      />
    );
  } else {
    const numeric = ["integer", "cpf", "postalCode"].includes(spec.kind);
    const decimal = ["money", "decimal", "percent"].includes(spec.kind);
    control = (
      <Input
        id={id}
        data-draft-input={spec.key}
        type={spec.kind === "date" ? "date" : "text"}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") submit();
          if (event.key === "Escape") onCancel();
        }}
        inputMode={numeric ? "numeric" : decimal ? "decimal" : undefined}
        maxLength={spec.maxLength ?? 120}
        aria-invalid={!!problem}
        autoComplete="off"
        autoFocus
      />
    );
  }

  return (
    <div
      className="mt-2 space-y-2 rounded-2xl border border-primary/30 bg-background/60 p-3"
      data-draft-editor={spec.key}
    >
      <Label htmlFor={id} className="text-[12px]">
        {spec.label}
      </Label>
      {control}
      {problem ? (
        <p className="text-[11px] text-destructive" data-draft-problem={spec.key}>
          {problem}
        </p>
      ) : (
        <p className="text-[11px] text-muted-foreground">
          {field.autoValue !== null
            ? `Automático: ${formatDraftValue(spec, field.autoValue)}. Deixe vazio ou igual para voltar ao automático.`
            : (spec.hint ?? "Vale só para este frete; o cadastro não muda.")}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={saving}>
          Cancelar
        </Button>
        <Button size="sm" data-draft-save={spec.key} onClick={submit} disabled={saving}>
          {saving ? "Salvando..." : "Salvar"}
        </Button>
      </div>
    </div>
  );
}
