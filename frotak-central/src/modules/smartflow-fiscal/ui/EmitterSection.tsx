import { useEffect, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { MapPin, Search } from "lucide-react";
import { toast } from "sonner";
import { StatusPill } from "@/components/kit/ui-kit";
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
import { Section } from "@/modules/tenants/ui/client-ui";
import {
  EMITTER_FIELD_LABEL,
  EMPTY_EMITTER,
  TAX_REGIMES,
  UFS,
  formatCnpj,
  hasProblems,
  retestAfterEmitterChange,
  validateEmitter,
  type EmitterDraft,
  type FieldProblems,
  type FiscalOverview,
  type Municipality,
} from "@/modules/smartflow-fiscal/domain/fiscal";
import {
  saveSmartflowEmitterFn,
  searchFiscalMunicipalitiesFn,
} from "@/modules/smartflow-fiscal/server";
import { Notice } from "@/modules/smartflow-fiscal/ui/fiscal-ui";
import { useFiscalAction, when } from "@/modules/smartflow-fiscal/ui/use-fiscal-action";

type TextField = Exclude<keyof EmitterDraft, "taxRegime" | "ibgeCityCode">;

const LAYOUT: Array<{
  key: TextField;
  span?: string;
  placeholder?: string;
  inputMode?: "numeric";
}> = [
  { key: "cnpj", placeholder: "00.000.000/0000-00" },
  { key: "legalName", span: "sm:col-span-2" },
  { key: "tradeName" },
  { key: "stateRegistration", inputMode: "numeric", placeholder: "Só números" },
  { key: "rntrc", inputMode: "numeric", placeholder: "8 dígitos" },
  { key: "phone", inputMode: "numeric", placeholder: "DDD e número" },
  { key: "email" },
  { key: "postalCode", inputMode: "numeric", placeholder: "00000-000" },
  { key: "addressStreet", span: "sm:col-span-2" },
  { key: "addressNumber" },
  { key: "addressComplement" },
  { key: "addressDistrict", span: "sm:col-span-2" },
];

function draftFrom(overview: FiscalOverview): EmitterDraft {
  const emitter = overview.emitter;
  if (!emitter) {
    return {
      ...EMPTY_EMITTER,
      cnpj: overview.tenant.cnpj ? formatCnpj(overview.tenant.cnpj) : "",
      legalName: overview.tenant.legalName.slice(0, 60),
      tradeName: (overview.tenant.tradeName ?? "").slice(0, 60),
    };
  }
  const { cityName: _city, uf: _uf, updatedAt: _at, updatedBy: _by, ...draft } = emitter;
  return { ...draft, cnpj: formatCnpj(draft.cnpj) };
}

function MunicipalityPicker({
  value,
  disabled,
  problem,
  onChange,
}: {
  value: Municipality | null;
  disabled: boolean;
  problem?: string;
  onChange: (next: Municipality) => void;
}) {
  const [uf, setUf] = useState(value?.uf ?? "todas");
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);
  const search = useQuery({
    queryKey: ["smartflow-fiscal", "municipalities", debounced, uf],
    queryFn: () =>
      searchFiscalMunicipalitiesFn({
        data: { query: debounced, uf: uf === "todas" ? null : uf },
      }),
    enabled: debounced.length >= 2,
    staleTime: 60_000,
  });
  const options = debounced.length >= 2 ? (search.data ?? []) : [];

  return (
    <div className="sm:col-span-2 lg:col-span-4" data-fiscal-field="ibgeCityCode">
      <Label className="text-xs">{EMITTER_FIELD_LABEL.ibgeCityCode} (IBGE)</Label>
      <div className="mt-1.5 grid gap-2 sm:grid-cols-[7rem_minmax(0,1fr)]">
        <Select value={uf} onValueChange={setUf} disabled={disabled}>
          <SelectTrigger className="rounded-xl" aria-label="UF do município">
            <SelectValue placeholder="UF" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="todas">Todas</SelectItem>
            {UFS.map((item) => (
              <SelectItem key={item} value={item}>
                {item}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            disabled={disabled}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Digite o nome ou o código IBGE"
            className="rounded-xl pl-9"
            aria-label="Buscar município"
            data-fiscal-municipality-search
          />
        </div>
      </div>
      {value ? (
        <p
          className="mt-1.5 flex items-center gap-1.5 text-xs"
          data-fiscal-municipality-selected={value.code}
        >
          <MapPin className="size-3.5 text-success" />
          <strong>
            {value.name}/{value.uf}
          </strong>
          <span className="text-muted-foreground">· código {value.code}</span>
        </p>
      ) : null}
      {options.length ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {options.map((option) => (
            <button
              key={option.code}
              type="button"
              disabled={disabled}
              data-fiscal-municipality-option={option.code}
              onClick={() => {
                onChange(option);
                setQuery("");
              }}
              className="rounded-full border border-border bg-background/60 px-3 py-1 text-xs hover:border-primary hover:text-primary"
            >
              {option.name}/{option.uf}
            </button>
          ))}
        </div>
      ) : debounced.length >= 2 && search.isSuccess ? (
        <p className="mt-1.5 text-[11px] text-muted-foreground">Nenhum município com esse nome.</p>
      ) : null}
      {problem ? (
        <p className="mt-1 text-[11px] text-destructive" data-fiscal-problem="ibgeCityCode">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

/** Empresa emitente do CT-e e do MDF-e (demanda 05). */
export function EmitterSection({
  tenantId,
  overview,
  canOperate,
  onOverview,
}: {
  tenantId: string;
  overview: FiscalOverview;
  canOperate: boolean;
  onOverview: (next: FiscalOverview) => void;
}) {
  const [form, setForm] = useState<EmitterDraft>(() => draftFrom(overview));
  const [city, setCity] = useState<Municipality | null>(() =>
    overview.emitter
      ? {
          code: overview.emitter.ibgeCityCode,
          name: overview.emitter.cityName,
          uf: overview.emitter.uf,
        }
      : null,
  );
  const [problems, setProblems] = useState<FieldProblems>({});
  const { busy, run } = useFiscalAction();
  const emitter = overview.emitter;
  const disabled = !canOperate || busy !== null;

  function set(key: keyof EmitterDraft, value: string) {
    setForm((previous) => ({ ...previous, [key]: value }));
    setProblems((previous) => {
      if (!previous[key]) return previous;
      const next = { ...previous };
      delete next[key];
      return next;
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = validateEmitter(form, overview.tenant.cnpj);
    setProblems(found);
    if (hasProblems(found)) {
      toast.error("Confira os campos marcados.");
      return;
    }
    const saved = await run(
      "save",
      () => saveSmartflowEmitterFn({ data: { tenantId, emitter: form } }),
      "Não foi possível salvar a empresa emitente.",
    );
    if (!saved) return;
    const retest = retestAfterEmitterChange(overview, saved);
    onOverview(saved);
    setForm(draftFrom(saved));
    if (retest.length === 0) {
      toast.success("Empresa emitente salva.");
      return;
    }
    const names = retest.map((provider) => (provider === "focus_nfe" ? "a Focus NF" : "a ANTT"));
    toast.warning(
      `Empresa emitente salva. Com o CNPJ ou o RNTRC novo, teste de novo a conexão com ${names.join(" e ")}.`,
    );
  }

  return (
    <Section
      title="Empresa emitente"
      description="CNPJ, inscrição estadual, RNTRC e endereço que vão no CT-e, no MDF-e e no CIOT. Precisa ser o cliente ou uma filial dele (mesma raiz de CNPJ)."
      actions={
        <StatusPill tone={emitter ? "success" : "warning"} dot>
          {emitter ? "Cadastrada" : "Falta cadastrar"}
        </StatusPill>
      }
    >
      <form
        onSubmit={(event) => void submit(event)}
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
        data-fiscal-section="emitter"
        noValidate
      >
        {LAYOUT.map((field) => {
          const id = `fiscal-emitter-${field.key}`;
          const problem = problems[field.key];
          return (
            <div key={field.key} className={field.span ?? ""} data-fiscal-field={field.key}>
              <Label htmlFor={id} className="text-xs">
                {EMITTER_FIELD_LABEL[field.key]}
              </Label>
              <Input
                id={id}
                value={form[field.key]}
                disabled={disabled}
                inputMode={field.inputMode}
                placeholder={field.placeholder}
                aria-invalid={problem ? true : undefined}
                onChange={(event) => set(field.key, event.target.value)}
                className="mt-1.5 rounded-xl"
              />
              {problem ? (
                <p className="mt-1 text-[11px] text-destructive" data-fiscal-problem={field.key}>
                  {problem}
                </p>
              ) : null}
            </div>
          );
        })}

        <div data-fiscal-field="taxRegime" className="sm:col-span-2">
          <Label className="text-xs">{EMITTER_FIELD_LABEL.taxRegime}</Label>
          <Select
            value={form.taxRegime}
            onValueChange={(value) => set("taxRegime", value)}
            disabled={disabled}
          >
            <SelectTrigger className="mt-1.5 rounded-xl" aria-label="Regime tributário">
              <SelectValue placeholder="Escolha" />
            </SelectTrigger>
            <SelectContent>
              {TAX_REGIMES.map((regime) => (
                <SelectItem key={regime.code} value={regime.code}>
                  {regime.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {problems.taxRegime ? (
            <p className="mt-1 text-[11px] text-destructive" data-fiscal-problem="taxRegime">
              {problems.taxRegime}
            </p>
          ) : null}
        </div>

        <MunicipalityPicker
          value={city}
          disabled={disabled}
          problem={problems.ibgeCityCode}
          onChange={(next) => {
            setCity(next);
            set("ibgeCityCode", next.code);
          }}
        />

        <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2 lg:col-span-4">
          <p className="text-[11px] text-muted-foreground">
            {emitter?.updatedAt ? `Salva em ${when(emitter.updatedAt, emitter.updatedBy)}.` : ""}
          </p>
          {canOperate ? (
            <Button type="submit" disabled={busy !== null} data-fiscal-emitter-save>
              {busy === "save" ? "Salvando..." : "Salvar empresa emitente"}
            </Button>
          ) : (
            <Notice tone="info">
              Seu papel permite só consultar. Peça a um operador para alterar.
            </Notice>
          )}
        </div>
      </form>
    </Section>
  );
}
