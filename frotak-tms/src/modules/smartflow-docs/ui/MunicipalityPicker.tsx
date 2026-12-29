import { useEffect, useState } from "react";
import { MapPin, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { Municipality } from "@/modules/smartflow-docs/application/ports";
import { smartflowFiscal } from "@/modules/smartflow-docs/container";
import { UFS } from "@/modules/smartflow-docs/domain/fiscal";

/**
 * Municipio da tabela do IBGE (codigo de 7 digitos), usado no cadastro fiscal (demanda 07) e no
 * rascunho dos documentos (demanda 10). onSelect devolve o municipio inteiro (nome e UF).
 */
export function MunicipalityPicker({
  id,
  value,
  onChange,
  onSelect,
  ufHint,
}: {
  id: string;
  value: string;
  onChange: (code: string) => void;
  onSelect?: (municipality: Municipality | null) => void;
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
              onSelect?.(null);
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
                    onSelect?.(item);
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
