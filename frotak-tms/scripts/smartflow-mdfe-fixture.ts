import { ciotReady, manual, NOW } from "./smartflow-ciot-fixture.ts";
import type { DocumentContext } from "@/modules/smartflow-docs/domain/documentDraft";

// Frete de teste do MDF-e (Onda 6): o frete do CIOT com o CT-e autorizado e o CIOT gerado, cavalo e
// uma carreta proprios, descarregamento em Salvador/BA. Usado pelos testes do dominio e do servidor.

export { NOW, manual };
export const CTE_KEY = "28261214725836000168570010000000151000000150";
export const CIOT_CODE = "123456789012";

export function mdfeContext(): DocumentContext {
  const ctx = ciotReady();
  ctx.freight.streams = { nfe: "aprovada", cte: "autorizado", ciot: "gerado", mdfe: "pendente" };
  ctx.documents = [
    {
      id: "cte1",
      docType: "cte",
      status: "autorizado",
      accessKey: CTE_KEY,
      number: "15",
      series: "1",
      ciotCode: null,
      protocol: "328260000000001",
      value: 4500,
    },
    {
      id: "ciot1",
      docType: "ciot",
      status: "gerado",
      accessKey: null,
      number: null,
      series: null,
      ciotCode: CIOT_CODE,
      protocol: null,
      provider: "antt",
      ciotResponsible: null,
    },
  ];
  ctx.mdfeHistory = { last: null, open: [] };
  return ctx;
}

/** MDF-e pronto para emitir: so os dados que nao vem de cadastro, digitados no rascunho. */
export function mdfeReady(): DocumentContext {
  const ctx = mdfeContext();
  ctx.drafts.mdfe = {
    "carga.ncm": manual("25210000"),
    "seguro.responsavel": manual("1"),
    "seguro.seguradora_cnpj": manual("61198164000160"),
    "seguro.seguradora_nome": manual("Seguradora Teste S.A."),
    "seguro.apolice": manual("APOLICE-001"),
    "seguro.averbacao": manual("AVERB-0001"),
    "pagamento.meio": manual("banco"),
    "pagamento.banco": manual("001"),
    "pagamento.agencia": manual("1234"),
  };
  return ctx;
}
