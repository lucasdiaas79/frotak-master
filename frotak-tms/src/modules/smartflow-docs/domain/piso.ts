// Piso minimo de frete da ANTT (demanda 21, D57). Funcao pura: recebe as versoes vigentes da tabela
// (public.get_smartflow_document_context -> piso) e os dados da operacao e diz se o valor do frete
// cobre o piso. Cada versao traz a norma, a vigencia, a fonte e se e oficial ou de teste. O calculo
// segue a Resolucao ANTT 5.867/2020: piso = distancia x CCD + CC, com a tabela A (lotacao) ou C
// (alto desempenho), pelo tipo de carga e pelo numero de eixos da composicao. Retorno vazio soma o
// fator da propria versao x CCD x distancia; versao sem esse fator nao decide sozinha.

export type PisoTable = "A" | "C";

export interface PisoCoefficient {
  tabela: string;
  tipoCarga: number;
  eixos: number;
  ccd: number;
  cc: number;
}

export interface PisoVersion {
  id: string;
  norma: string;
  situacao: "oficial" | "teste";
  vigenciaInicio: string;
  vigenciaFim: string | null;
  fonte: string;
  publicadoEm: string | null;
  parametros: Record<string, unknown>;
  observacao: string | null;
  coeficientes: PisoCoefficient[];
}

export interface PisoContext {
  /** Data de hoje em Brasilia, como o banco calculou. */
  today: string;
  versions: PisoVersion[];
}

export type PisoSituation = "conforme" | "abaixo" | "sem_tabela" | "sem_regra" | "nao_aplica";

export interface PisoInput {
  /** 1 lotacao, 2 fracionada: o piso so vale na lotacao (DCS, regra B80). */
  operationType: string | null;
  cargoType: number | null;
  axles: number | null;
  distanceKm: number | null;
  highPerformance: boolean;
  emptyReturn: boolean;
  freightValue: number | null;
  environment: "homologacao" | "producao" | null;
}

export interface PisoEvaluation {
  situacao: PisoSituation;
  versao: string | null;
  norma: string | null;
  fonte: string | null;
  versaoTeste: boolean;
  tabela: PisoTable | null;
  tipoCarga: number | null;
  eixos: number | null;
  distanciaKm: number | null;
  ccd: number | null;
  cc: number | null;
  retornoVazio: boolean;
  fatorRetorno: number | null;
  piso: number | null;
  valorFrete: number | null;
  diferenca: number | null;
  mensagem: string;
}

/** Eixos com coeficiente nas tabelas da ANTT. */
export const PISO_AXLES: readonly number[] = [2, 3, 4, 5, 6, 7, 9];

const round2 = (value: number) => Math.round(value * 100) / 100;

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

export function formatPisoMoney(value: number) {
  return money.format(value);
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Versao que vale hoje: a de inicio mais recente. Em producao, versao de teste nao conta. */
export function currentPisoVersion(
  context: PisoContext | null | undefined,
  environment: PisoInput["environment"],
): PisoVersion | null {
  if (!context) return null;
  const today = context.today;
  const valid = context.versions
    .filter((version) => version.vigenciaInicio <= today)
    .filter((version) => !version.vigenciaFim || version.vigenciaFim >= today)
    .filter((version) => environment !== "producao" || version.situacao === "oficial")
    .sort((a, b) =>
      a.vigenciaInicio === b.vigenciaInicio
        ? a.id.localeCompare(b.id)
        : b.vigenciaInicio.localeCompare(a.vigenciaInicio),
    );
  return valid[0] ?? null;
}

function base(input: PisoInput, version: PisoVersion | null, table: PisoTable | null) {
  return {
    versao: version?.id ?? null,
    norma: version?.norma ?? null,
    fonte: version?.fonte ?? null,
    versaoTeste: version?.situacao === "teste",
    tabela: table,
    tipoCarga: input.cargoType,
    eixos: input.axles,
    distanciaKm: input.distanceKm,
    retornoVazio: input.emptyReturn,
    valorFrete: input.freightValue,
  };
}

/** Confere o valor do frete contra o piso da versao vigente. */
export function evaluatePiso(
  context: PisoContext | null | undefined,
  input: PisoInput,
): PisoEvaluation {
  const empty = {
    ccd: null,
    cc: null,
    fatorRetorno: null,
    piso: null,
    diferenca: null,
  };
  if (input.operationType !== "1") {
    return {
      ...base(input, null, null),
      ...empty,
      situacao: "nao_aplica",
      mensagem: "Carga fracionada: a ANTT não aplica o piso mínimo.",
    };
  }
  const table: PisoTable = input.highPerformance ? "C" : "A";
  const version = currentPisoVersion(context, input.environment);
  if (!version) {
    return {
      ...base(input, null, table),
      ...empty,
      situacao: "sem_tabela",
      mensagem:
        input.environment === "producao"
          ? "Nenhuma tabela oficial do piso mínimo está cadastrada para hoje. Confira o valor na tabela da ANTT antes de declarar."
          : "Nenhuma tabela do piso mínimo está cadastrada para hoje. Confira o valor na tabela da ANTT antes de declarar.",
    };
  }
  const coefficient = version.coeficientes.find(
    (item) =>
      item.tabela === table && item.tipoCarga === input.cargoType && item.eixos === input.axles,
  );
  if (!coefficient || input.distanceKm === null || input.distanceKm <= 0) {
    const reason = !coefficient
      ? `A tabela ${table} da versão ${version.id} não tem coeficiente para o tipo de carga ${input.cargoType ?? "-"} com ${input.axles ?? "-"} eixos.`
      : "Informe a distância para calcular o piso.";
    return {
      ...base(input, version, table),
      ...empty,
      situacao: "sem_tabela",
      mensagem: `${reason} Confira o valor na tabela da ANTT antes de declarar.`,
    };
  }
  const factor = finite(version.parametros.retornoVazioFator);
  if (input.emptyReturn && factor === null) {
    return {
      ...base(input, version, table),
      ...empty,
      ccd: coefficient.ccd,
      cc: coefficient.cc,
      situacao: "sem_regra",
      mensagem: `A versão ${version.id} não traz a regra do retorno vazio. Confira o valor na tabela da ANTT antes de declarar.`,
    };
  }
  const distance = input.distanceKm;
  const going = round2(distance * coefficient.ccd + coefficient.cc);
  const back =
    input.emptyReturn && factor !== null ? round2(factor * coefficient.ccd * distance) : 0;
  const piso = round2(going + back);
  const value = input.freightValue ?? 0;
  const difference = round2(value - piso);
  const below = value + 0.005 < piso;
  return {
    ...base(input, version, table),
    ccd: coefficient.ccd,
    cc: coefficient.cc,
    fatorRetorno: input.emptyReturn ? factor : null,
    piso,
    diferenca: difference,
    situacao: below ? "abaixo" : "conforme",
    mensagem: below
      ? `O frete de ${formatPisoMoney(value)} fica ${formatPisoMoney(-difference)} abaixo do piso mínimo de ${formatPisoMoney(piso)} (tabela ${table}). A ANTT recusa a declaração (regra B80): ajuste o valor do frete.`
      : `Piso mínimo de ${formatPisoMoney(piso)} (tabela ${table}, versão ${version.id}); o frete cobre o piso.`,
  };
}

/** Situacao que pede a confirmacao do operador antes de declarar (sem tabela ou sem regra). */
export function pisoNeedsConfirmation(evaluation: PisoEvaluation) {
  return evaluation.situacao === "sem_tabela" || evaluation.situacao === "sem_regra";
}

/** Retrato que vai gravado no documento (o banco confere a situacao e a versao). */
export function pisoRecord(
  evaluation: PisoEvaluation,
  confirmation?: { by: string; label: string; at: string } | null,
) {
  return {
    situacao: evaluation.situacao,
    versao: evaluation.versao,
    norma: evaluation.norma,
    versaoTeste: evaluation.versaoTeste,
    tabela: evaluation.tabela,
    tipoCarga: evaluation.tipoCarga,
    eixos: evaluation.eixos,
    distanciaKm: evaluation.distanciaKm,
    ccd: evaluation.ccd,
    cc: evaluation.cc,
    retornoVazio: evaluation.retornoVazio,
    fatorRetorno: evaluation.fatorRetorno,
    piso: evaluation.piso,
    valorFrete: evaluation.valorFrete,
    diferenca: evaluation.diferenca,
    ...(confirmation
      ? {
          confirmacao: {
            confirmado: true,
            por: confirmation.by,
            porNome: confirmation.label,
            em: confirmation.at,
          },
        }
      : {}),
  };
}
