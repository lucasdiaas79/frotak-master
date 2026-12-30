import type { CiotRectifyField } from "@/modules/smartflow-docs/application/ciot";
import { CARGO_TYPE_ANTT } from "@/modules/smartflow-docs/domain/draftCatalog";
import { formatPisoMoney } from "@/modules/smartflow-docs/domain/piso";

// Formatos do CIOT na tela (cartao, dialogos e retificacoes).

const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });

const DAY_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

export function formatCiotDate(value: string | null | undefined) {
  if (!value) return null;
  // Data sem hora (inicio e fim da viagem) vale como dia de Brasilia: nao passa pelo fuso.
  const day = DAY_ONLY.exec(value);
  if (day) return `${day[3]}/${day[2]}/${day[1]}`;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : dateTime.format(date);
}

/** Erro de uma chamada: o codigo na frente, sem repetir quando a mensagem ja comeca com ele. */
export function formatAttemptError(code: string | null | undefined, message: string) {
  if (!code || message.startsWith(`${code}:`) || message.startsWith(`${code} `)) return message;
  return `${code}: ${message}`;
}

/** Valor da retificacao para mostrar: dinheiro, peso, natureza ou tipo da carga. */
export function formatCiotValue(field: CiotRectifyField, value: string | null | undefined) {
  if (value === null || value === undefined || value === "") return "—";
  if (field === "valorFrete") {
    const number = Number(value);
    return Number.isFinite(number) ? formatPisoMoney(number) : value;
  }
  if (field === "pesoCarga") {
    const number = Number(value);
    return Number.isFinite(number)
      ? `${number.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} kg`
      : value;
  }
  if (field === "tipoCarga") {
    return CARGO_TYPE_ANTT.find((item) => item.value === value)?.label ?? value;
  }
  return value;
}
