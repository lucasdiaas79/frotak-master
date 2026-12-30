import type { CiotIdGenerator } from "@/modules/smartflow-docs/application/ciotServer";
import { CteServerError } from "@/modules/smartflow-docs/application/cteServer";
import { isOfficialAnttUrl, simulatedOperationId } from "@/modules/smartflow-docs/domain/ciotAntt";

// Identificador da operacao de transporte (D55). O DCS exige o gerador oficial da ANTT (DLL ou
// executavel, regra B4), que ainda nao foi entregue. Ate la so existe o gerador simulado, ligado
// com SMARTFLOW_ANTT_ID_GENERATOR=simulador e recusado para qualquer endereco da ANTT: o FrotaK
// nunca declara na ANTT com um identificador inventado. Sem gerador, a declaracao para com
// SMARTFLOW_CIOT_ID_GENERATOR_MISSING.

export class EnvCiotIdGenerator implements CiotIdGenerator {
  async generate(input: { cnpj: string; year: number; sequence: number; baseUrl: string }) {
    const mode = process.env.SMARTFLOW_ANTT_ID_GENERATOR?.trim().toLowerCase();
    if (mode === "simulador" && !isOfficialAnttUrl(input.baseUrl)) {
      return simulatedOperationId(input.year, input.sequence);
    }
    throw new CteServerError("SMARTFLOW_CIOT_ID_GENERATOR_MISSING", 503);
  }
}
