import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, MapPin, Plus, Search, X } from "lucide-react";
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
import { cn } from "@/lib/utils";
import type { FiscalRecord, Municipality } from "@/modules/smartflow-docs/application/ports";
import { saveSmartflowCadastro, smartflowFiscal } from "@/modules/smartflow-docs/container";
import {
  CADASTRO_FIELDS,
  CADASTRO_KIND_LABEL,
  driverValues,
  ownerValues,
  partyValues,
  unitValues,
  type CadastroField,
  type CadastroKind,
  type FieldValues,
} from "@/modules/smartflow-docs/domain/cadastroFields";
import { UFS, formatTaxId } from "@/modules/smartflow-docs/domain/fiscal";
import type { OwnerSnapshot } from "@/modules/smartflow-docs/domain/readiness";

export interface FiscalTarget {
  kind: CadastroKind;
  id: string;
}

interface Loaded {
  target: FiscalTarget;
  stored: FieldValues;
  form: FieldValues;
  subject: string;
  ownership: string | null;
  /** UF para filtrar a busca do municipio (a do cadastro). */
  ufHint: string | null;
}

const NONE = "__none__";

function loadedOf(target: FiscalTarget, record: FiscalRecord): Loaded {
  switch (record.kind) {
    case "sender":
    case "recipient": {
      const { stored, form } = partyValues(record.party);
      const place = record.party.city
        ? `${record.party.city}${record.party.state ? `/${record.party.state}` : ""}`
        : null;
      return {
        target,
        stored,
        form,
        subject: [record.party.name, place].filter(Boolean).join(" · "),
        ownership: null,
        ufHint: record.party.municipality?.uf ?? record.party.state?.toUpperCase() ?? null,
      };
    }
    case "driver": {
      const values = driverValues(record.driver);
      return {
        target,
        stored: values,
        form: values,
        subject: record.driver.name ?? "",
        ownership: null,
        ufHint: null,
      };
    }
    case "vehicle":
    case "trailer": {
      const values = unitValues(record.unit);
      return {
        target,
        stored: values,
        form: values,
        subject: `Placa ${record.unit.plate ?? "-"}`,
        ownership: record.unit.ownership,
        ufHint: null,
      };
    }
    default: {
      const values = ownerValues(record.owner);
      return {
        target,
        stored: values,
        form: values,
        subject: record.owner.name ?? "",
        ownership: null,
        ufHint: null,
      };
    }
  }
}

/**
 * Correcao explicita dos dados fiscais de um cadastro (demanda 07, D34): abre pelo checklist do
 * frete ou pela tela de cadastro, grava so o que mudou e o banco registra o antes e o depois.
 * Com dois alvos (cliente que e remetente e destinatario), grava os dois.
 */
export function CadastroFiscalDialog({
  open,
  onOpenChange,
  targets,
  tenantId,
  freightId = null,
  focusField = null,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  targets: FiscalTarget[];
  tenantId: string;
  freightId?: string | null;
  focusField?: string | null;
  onSaved?: () => void;
}) {
  const primary = targets[0];
  const kind = primary?.kind ?? "driver";
  const targetsKey = targets.map((target) => `${target.kind}:${target.id}`).join(",");
  const [loaded, setLoaded] = useState<Loaded[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [values, setValues] = useState<FieldValues>({});
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [owners, setOwners] = useState<OwnerSnapshot[]>([]);
  const [newOwner, setNewOwner] = useState<FieldValues | null>(null);
  const [ownerProblems, setOwnerProblems] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open || targets.length === 0) return;
    let cancelled = false;
    setLoaded(null);
    setLoadError(null);
    setProblems({});
    setNewOwner(null);
    setOwnerProblems({});
    Promise.all(targets.map((target) => smartflowFiscal.loadFiscalRecord(target.kind, target.id)))
      .then((records) => {
        if (cancelled) return;
        if (records.some((record) => record === null)) {
          setLoadError("Cadastro não encontrado. Atualize a página e tente de novo.");
          return;
        }
        const list = records.map((record, index) => loadedOf(targets[index], record!));
        setLoaded(list);
        setValues(list[0].form);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setLoadError(error instanceof Error ? error.message : "Falha ao carregar o cadastro.");
        }
      });
    if (kind === "vehicle" || kind === "trailer") {
      smartflowFiscal
        .listOwners(tenantId)
        .then((list) => !cancelled && setOwners(list))
        .catch(() => !cancelled && setOwners([]));
    }
    return () => {
      cancelled = true;
    };
    // targetsKey resume os alvos; o array muda de identidade a cada render do pai.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, targetsKey, tenantId, kind]);

  const first = loaded?.[0] ?? null;
  const fields = useMemo(() => {
    const all = CADASTRO_FIELDS[kind];
    if (kind !== "vehicle" && kind !== "trailer") return all;
    // Proprietario so importa para veiculo de terceiro (ou quando ja tem um).
    const showOwner = first?.ownership === "terceiro" || !!first?.stored.ownerId;
    return all.filter((field) => field.key !== "ownerId" || showOwner);
  }, [kind, first]);

  const set = (key: string, value: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    setProblems((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  };

  async function submit() {
    if (!loaded) return;
    setSaving(true);
    let current = values;
    // Proprietario novo primeiro: o veiculo passa a apontar para ele.
    if (newOwner) {
      const created = await saveSmartflowCadastro({
        kind: "owner",
        id: null,
        stored: {},
        values: newOwner,
        freightId,
        tenantId,
      });
      if (!created.ok) {
        setSaving(false);
        setOwnerProblems(created.problems);
        toast.error("Proprietário não cadastrado", { description: created.message });
        return;
      }
      current = { ...current, ownerId: created.result.id };
    }
    let changed = 0;
    for (const item of loaded) {
      const outcome = await saveSmartflowCadastro({
        kind: item.target.kind,
        id: item.target.id,
        stored: item.stored,
        values: current,
        freightId,
        tenantId,
      });
      if (!outcome.ok) {
        setSaving(false);
        setProblems(outcome.problems);
        toast.error("Cadastro não salvo", { description: outcome.message });
        return;
      }
      changed += outcome.result.changed.filter(
        (column) => column !== "city" && column !== "state",
      ).length;
    }
    setSaving(false);
    toast.success(changed ? "Cadastro atualizado" : "Nada mudou", {
      description: changed
        ? `${changed} ${changed === 1 ? "campo corrigido" : "campos corrigidos"}${
            freightId ? "; a correção ficou no histórico do frete" : ""
          }.`
        : "Os dados já estavam assim.",
    });
    onSaved?.();
    onOpenChange(false);
  }

  const title = `Dados fiscais · ${CADASTRO_KIND_LABEL[kind]}`;
  const description =
    targets.length > 1
      ? "Vale para o cliente como remetente e como destinatário. Só os campos alterados são gravados."
      : "Corrige o cadastro mestre. Só os campos alterados são gravados.";

  return (
    <Modal
      open={open}
      onOpenChange={(value) => !saving && onOpenChange(value)}
      title={title}
      description={description}
      size="lg"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancelar
          </Button>
          <Button onClick={() => void submit()} disabled={saving || !loaded}>
            {saving ? "Salvando..." : "Salvar dados fiscais"}
          </Button>
        </div>
      }
    >
      <div data-fiscal-dialog={kind} className="space-y-4">
        {loadError && (
          <p className="rounded-2xl border border-destructive/25 bg-destructive/10 p-3 text-[12px] text-destructive">
            {loadError}
          </p>
        )}
        {!loaded && !loadError && (
          <p className="inline-flex items-center gap-2 text-[12px] text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" /> Carregando o cadastro...
          </p>
        )}
        {first && (
          <>
            {first.subject && (
              <p className="text-[13px] font-bold text-foreground" data-fiscal-subject>
                {first.subject}
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              {fields.map((field) => (
                <FieldControl
                  key={field.key}
                  field={field}
                  value={values[field.key] ?? ""}
                  problem={problems[field.key]}
                  highlighted={focusField === field.key}
                  onChange={(value) => set(field.key, value)}
                  ufHint={first.ufHint}
                  owners={owners}
                  creatingOwner={newOwner !== null}
                  onCreateOwner={() => setNewOwner(ownerValues(null))}
                />
              ))}
            </div>
            {newOwner && (
              <div
                data-fiscal-new-owner
                className="space-y-3 rounded-2xl border border-primary/30 bg-primary/5 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[12.5px] font-bold text-foreground">Novo proprietário</p>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setNewOwner(null);
                      setOwnerProblems({});
                    }}
                  >
                    <X className="size-3.5" /> Cancelar
                  </Button>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  {CADASTRO_FIELDS.owner.map((field) => (
                    <FieldControl
                      key={field.key}
                      field={field}
                      idPrefix="owner"
                      value={newOwner[field.key] ?? ""}
                      problem={ownerProblems[field.key]}
                      highlighted={false}
                      onChange={(value) =>
                        setNewOwner((current) => ({ ...(current ?? {}), [field.key]: value }))
                      }
                      ufHint={null}
                      owners={[]}
                      creatingOwner={false}
                      onCreateOwner={() => undefined}
                    />
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

function FieldControl({
  field,
  value,
  problem,
  highlighted,
  onChange,
  ufHint,
  owners,
  creatingOwner,
  onCreateOwner,
  idPrefix = "fiscal",
}: {
  field: CadastroField;
  value: string;
  problem: string | undefined;
  highlighted: boolean;
  onChange: (value: string) => void;
  ufHint: string | null;
  owners: OwnerSnapshot[];
  creatingOwner: boolean;
  onCreateOwner: () => void;
  idPrefix?: string;
}) {
  const id = `${idPrefix}-${field.key}`;
  const wide = field.input === "municipality" || field.input === "owner" || field.key === "street";
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (highlighted) inputRef.current?.focus();
  }, [highlighted]);

  let control: React.ReactNode;
  if (field.input === "select" || field.input === "uf") {
    const options =
      field.input === "uf" ? UFS.map((uf) => ({ code: uf, label: uf })) : (field.options ?? []);
    control = (
      <Select value={value || undefined} onValueChange={onChange}>
        <SelectTrigger id={id} aria-invalid={!!problem}>
          <SelectValue placeholder="Escolha" />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.code} value={option.code}>
              {/* Codigo da SEFAZ (rodado, carroceria) ajuda quem confere o DACTE; o interno, nao. */}
              {/^\d+$/.test(option.code) ? `${option.code} · ${option.label}` : option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  } else if (field.input === "municipality") {
    control = <MunicipalityPicker id={id} value={value} onChange={onChange} ufHint={ufHint} />;
  } else if (field.input === "owner") {
    control = (
      <div className="flex flex-col gap-2 sm:flex-row">
        <Select
          value={value || NONE}
          onValueChange={(next) => onChange(next === NONE ? "" : next)}
          disabled={creatingOwner}
        >
          <SelectTrigger id={id} className="sm:flex-1" aria-invalid={!!problem}>
            <SelectValue placeholder="Escolha o proprietário" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>Sem proprietário</SelectItem>
            {owners.map((owner) => (
              <SelectItem key={owner.id} value={owner.id}>
                {owner.name} · {formatTaxId(owner.taxId)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={onCreateOwner}
          disabled={creatingOwner}
        >
          <Plus className="size-3.5" /> Novo proprietário
        </Button>
      </div>
    );
  } else {
    const numeric = ["cpf", "postalCode", "phone", "renavam", "rntrc", "integer"].includes(
      field.input,
    );
    control = (
      <Input
        ref={inputRef}
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={field.placeholder}
        maxLength={field.maxLength ?? (field.input === "taxId" ? 18 : undefined)}
        inputMode={numeric ? "numeric" : field.input === "decimal" ? "decimal" : undefined}
        aria-invalid={!!problem}
        autoComplete="off"
      />
    );
  }

  return (
    <div
      data-fiscal-field={field.key}
      className={cn(
        "space-y-1.5 rounded-2xl",
        wide && "sm:col-span-2",
        highlighted && "ring-2 ring-primary/45 ring-offset-2 ring-offset-background",
      )}
    >
      <Label htmlFor={id} className="text-[12px]">
        {field.label}
        {field.required ? " *" : ""}
      </Label>
      {control}
      {problem ? (
        <p data-fiscal-problem={field.key} className="text-[11px] text-destructive">
          {problem}
        </p>
      ) : field.hint ? (
        <p className="text-[11px] text-muted-foreground">{field.hint}</p>
      ) : null}
    </div>
  );
}

function MunicipalityPicker({
  id,
  value,
  onChange,
  ufHint,
}: {
  id: string;
  value: string;
  onChange: (code: string) => void;
  ufHint: string | null;
}) {
  const [selected, setSelected] = useState<Municipality | null>(null);
  const [query, setQuery] = useState("");
  const [uf, setUf] = useState<string>(ufHint && UFS.includes(ufHint as never) ? ufHint : "all");
  const [results, setResults] = useState<Municipality[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (!value) {
      setSelected(null);
      return;
    }
    if (selected?.code === value) return;
    let cancelled = false;
    smartflowFiscal
      .findMunicipality(value)
      .then((found) => !cancelled && setSelected(found))
      .catch(() => !cancelled && setSelected(null));
    return () => {
      cancelled = true;
    };
  }, [value, selected?.code]);

  useEffect(() => {
    const text = query.trim();
    if (text.length < 2) {
      setResults([]);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      smartflowFiscal
        .searchMunicipalities(text, uf === "all" ? null : uf, 8)
        .then((list) => !cancelled && setResults(list))
        .catch(() => !cancelled && setResults([]))
        .finally(() => !cancelled && setSearching(false));
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, uf]);

  return (
    <div className="space-y-2" data-municipality-picker>
      {selected && (
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-success/25 bg-success/10 px-3 py-2">
          <span className="inline-flex min-w-0 items-center gap-2 text-[12.5px] font-semibold text-foreground">
            <MapPin className="size-3.5 shrink-0 text-success" />
            <span className="truncate" data-municipality-selected={selected.code}>
              {selected.name}/{selected.uf} · {selected.code}
            </span>
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSelected(null);
              onChange("");
            }}
          >
            Trocar
          </Button>
        </div>
      )}
      {!selected && (
        <>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                id={id}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Digite o nome da cidade"
                className="pl-8"
                autoComplete="off"
              />
            </div>
            <Select value={uf} onValueChange={setUf}>
              <SelectTrigger className="w-[92px]" aria-label="UF do município">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">UF</SelectItem>
                {UFS.map((item) => (
                  <SelectItem key={item} value={item}>
                    {item}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {searching && (
            <p className="text-[11px] text-muted-foreground">Procurando na tabela do IBGE...</p>
          )}
          {!searching && query.trim().length >= 2 && results.length === 0 && (
            <p className="text-[11px] text-muted-foreground">Nenhum município encontrado.</p>
          )}
          {results.length > 0 && (
            <div role="listbox" aria-label="Municípios" className="grid gap-1">
              {results.map((item) => (
                <Button
                  key={item.code}
                  role="option"
                  aria-selected={false}
                  variant="ghost"
                  size="sm"
                  className="justify-between rounded-xl"
                  data-municipality-option={item.code}
                  onClick={() => {
                    setSelected(item);
                    setQuery("");
                    setResults([]);
                    onChange(item.code);
                  }}
                >
                  <span>
                    {item.name}/{item.uf}
                  </span>
                  <span className="font-mono text-[11px] text-muted-foreground">{item.code}</span>
                </Button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
