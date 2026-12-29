import { onlyDigits } from "@/modules/smartflow-docs/domain/fiscal";

// Carta de correcao do CT-e (demanda 19). A SEFAZ nao aceita corrigir valores, impostos,
// quantidades, dados que mudam remetente ou destinatario nem datas; o FrotaK so oferece os campos
// abaixo, com os nomes da API da Focus NF (campo_api = 1). Mesma lista e mesmos tamanhos de
// private.smartflow_cte_correction_field (migration 202612300001).

export interface CorrectionFieldSpec {
  /** Nome do campo na API da Focus NF. */
  field: string;
  label: string;
  group: "Carga e observações" | "Operação" | "Remetente" | "Destinatário";
  max: number;
  kind: "text" | "postalCode" | "phone";
}

export const CTE_CORRECTION_FIELDS: readonly CorrectionFieldSpec[] = [
  {
    field: "observacao",
    label: "Observações",
    group: "Carga e observações",
    max: 1000,
    kind: "text",
  },
  {
    field: "produto_predominante",
    label: "Produto predominante",
    group: "Carga e observações",
    max: 60,
    kind: "text",
  },
  {
    field: "outras_caracteristicas_carga",
    label: "Outras características da carga",
    group: "Carga e observações",
    max: 30,
    kind: "text",
  },
  {
    field: "natureza_operacao",
    label: "Natureza da operação",
    group: "Operação",
    max: 60,
    kind: "text",
  },
  ...partyFields("remetente", "Remetente", "do remetente"),
  ...partyFields("destinatario", "Destinatário", "do destinatário"),
];

function partyFields(
  suffix: "remetente" | "destinatario",
  group: "Remetente" | "Destinatário",
  who: string,
): CorrectionFieldSpec[] {
  return [
    { field: `logradouro_${suffix}`, label: `Logradouro ${who}`, group, max: 60, kind: "text" },
    { field: `numero_${suffix}`, label: `Número ${who}`, group, max: 60, kind: "text" },
    { field: `complemento_${suffix}`, label: `Complemento ${who}`, group, max: 60, kind: "text" },
    { field: `bairro_${suffix}`, label: `Bairro ${who}`, group, max: 60, kind: "text" },
    { field: `cep_${suffix}`, label: `CEP ${who}`, group, max: 8, kind: "postalCode" },
    { field: `telefone_${suffix}`, label: `Telefone ${who}`, group, max: 14, kind: "phone" },
  ];
}

/** O que nao se corrige e por que (texto da tela). */
export const CTE_CORRECTION_BLOCKED = [
  "Valores da prestação, impostos (base, alíquota, valor) e quantidades.",
  "Documento, nome e inscrição estadual do remetente, do destinatário e do tomador.",
  "Datas de emissão e de saída.",
  "CFOP, municípios de início e de fim e dados do emitente.",
] as const;

export const CTE_CORRECTION_LIMIT = 20;

export function correctionField(field: string) {
  return CTE_CORRECTION_FIELDS.find((item) => item.field === field) ?? null;
}

export type CorrectionCheck =
  { ok: true; field: CorrectionFieldSpec; value: string } | { ok: false; problem: string };

/** Confere antes de chamar o servidor; o banco repete a conferencia. */
export function checkCorrection(field: string, raw: string): CorrectionCheck {
  const spec = correctionField(field);
  if (!spec) {
    return {
      ok: false,
      problem: "Este campo não pode ser corrigido por carta de correção.",
    };
  }
  let value = raw.replace(/\s+/g, " ").trim();
  if (spec.kind === "postalCode") {
    value = onlyDigits(value);
    if (!/^\d{8}$/.test(value)) return { ok: false, problem: "O CEP tem 8 números." };
  } else if (spec.kind === "phone") {
    value = onlyDigits(value);
    if (!/^\d{6,14}$/.test(value)) {
      return { ok: false, problem: "Digite o telefone só com números (de 6 a 14)." };
    }
  }
  if (!value) return { ok: false, problem: "Digite o novo valor." };
  if (value.length > spec.max) {
    return { ok: false, problem: `Use no máximo ${spec.max} caracteres.` };
  }
  return { ok: true, field: spec, value };
}

/** Valor que saiu no CT-e para o campo (do JSON enviado), para o operador comparar. */
export function sentValue(payload: Record<string, unknown> | null | undefined, field: string) {
  const value = payload?.[field];
  return typeof value === "string" || typeof value === "number" ? String(value) : null;
}
