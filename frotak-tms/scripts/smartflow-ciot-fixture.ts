import { context as cteContext, manual, NOW } from "./smartflow-cte-fixture.ts";
import type { DocumentContext } from "@/modules/smartflow-docs/domain/documentDraft";
import type { PisoContext } from "@/modules/smartflow-docs/domain/piso";

// Frete de teste do CIOT (Onda 5): frota propria, ANTT pronta e elegivel, cavalo e uma carreta,
// a mesma tabela de piso de teste do E2E (TESTE-E2E). Usado pelos testes do dominio e do servidor.

export { NOW, manual };
export const ANTT_HML = "https://antt.simulador.local/pefServices";

export function piso(): PisoContext {
  return {
    today: "2026-12-30",
    versions: [
      {
        id: "TESTE-E2E",
        norma: "Tabela de teste do FrotaK (não oficial)",
        situacao: "teste",
        vigenciaInicio: "2026-01-01",
        vigenciaFim: null,
        fonte: "Coeficientes de teste para homologação",
        publicadoEm: null,
        parametros: { retornoVazioFator: 0.92 },
        observacao: null,
        coeficientes: [
          { tabela: "A", tipoCarga: 5, eixos: 5, ccd: 6.0, cc: 600 },
          { tabela: "C", tipoCarga: 5, eixos: 5, ccd: 4.5, cc: 450 },
        ],
      },
    ],
  };
}

export function ciotContext(): DocumentContext {
  const ctx = cteContext();
  ctx.freight.requirements = { nfe: true, cte: true, ciot: true, mdfe: true, motorista: true };
  ctx.freight.streams = { nfe: "aprovada", cte: "autorizado", ciot: "pendente", mdfe: "pendente" };
  ctx.integrations.antt = {
    status: "active",
    environment: "homologacao",
    credentialSet: true,
    test: { ok: true, eligible: true },
    ready: true,
    certificate: { notAfter: "2027-06-30T00:00:00Z", cnpj: "14725836000168" },
  };
  ctx.vehicle = {
    id: "v1",
    plate: "SFA1A11",
    renavam: "00123456789",
    tareKg: 9000,
    capacityKg: 45000,
    capacityM3: null,
    wheelType: "03",
    bodyType: "00",
    licenseUf: "SE",
    axles: 3,
    ownership: "propria",
    owner: null,
  };
  ctx.trailers = [
    {
      id: "t1",
      plate: "SFB2B22",
      renavam: "00987654321",
      tareKg: 7000,
      capacityKg: 35000,
      capacityM3: 90,
      bodyType: "02",
      licenseUf: "SE",
      axles: 2,
      ownership: "propria",
      owner: null,
    },
  ];
  ctx.operation.loadedAt = "2026-12-30T12:00:00Z";
  ctx.piso = piso();
  return ctx;
}

/** CIOT pronto para declarar: so os dados que nao vem de cadastro, digitados no rascunho. */
export function ciotReady(): DocumentContext {
  const ctx = ciotContext();
  ctx.drafts.ciot = {
    data_fim: manual("2027-01-02"),
    distancia_km: manual(330),
    "carga.natureza": manual("2521"),
    "carga.tipo": manual("5"),
    "pagamento.tipo": manual("2"),
    "pagamento.banco": manual("001"),
    "pagamento.agencia": manual("1234"),
    "pagamento.conta": manual("56789-0"),
  };
  return ctx;
}
