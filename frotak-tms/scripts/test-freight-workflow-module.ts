import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  MANUAL_TARGET_OPTIONS,
  currentWorkflowRank,
  legacyManualMoveStatus,
  manualMoveErrorMessage,
  manualMoveRequirements,
  manualTargetByCode,
  nextDriverStepTarget,
} from "@/modules/fleet-core/domain/freightKanban";
import { freightStageById } from "@/modules/fleet-core/domain/freightWorkflow";
import {
  advanceFreightStage,
  freightCreationErrorMessage,
} from "@/modules/fleet-core/application/freightOperations";
import type { FreightDocument, Vehicle, VehicleFreightStage, VehicleStatus } from "@/lib/types";

const FREIGHT = "f-1";

const vehicle = (freightStage: VehicleFreightStage, status: VehicleStatus) =>
  ({ id: "v1", currentFreightId: FREIGHT, freightStage, status }) as Vehicle;

const doc = (kind: FreightDocument["kind"], status = "anexado", freightId = FREIGHT) =>
  ({ id: `${kind}-${status}`, vehicleId: "v1", freightId, kind, status }) as FreightDocument;

test("tabela de microetapas igual à da migration 202611300001", () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const sql = readFileSync(
    resolve(root, "supabase/migrations/202611300001_freight_workflow_corrections.sql"),
    "utf8",
  );
  const rows = [...sql.matchAll(/\('([A-Z_]+)', '([A-Z_]+)', '([a-z-]+)', (\d+), '[^']+'\)/g)].map(
    (match) => ({
      code: match[1],
      freightStage: match[2],
      status: match[3],
      rank: Number(match[4]),
    }),
  );
  assert.deepEqual(
    rows,
    MANUAL_TARGET_OPTIONS.map(({ code, freightStage, status, rank }) => ({
      code,
      freightStage,
      status,
      rank,
    })),
  );
});

test("posição no fluxo espelha o banco", () => {
  assert.equal(currentWorkflowRank(vehicle("DISPONIVEL", "aguardando-motorista")), 0);
  assert.equal(currentWorkflowRank(vehicle("EM_ROTA_CARREGAR", "rota-carregar")), 1);
  assert.equal(currentWorkflowRank(vehicle("EM_ROTA_CARREGAR", "parado-aguardando-carga")), 2);
  assert.equal(currentWorkflowRank(vehicle("ENTREGA_FINALIZADA", "parado-aguardando-comando")), 9);
  assert.equal(currentWorkflowRank(vehicle("ENTREGA_FINALIZADA", "rota-retornando")), 10);
});

test("avançar manualmente exige a nota, e nota reprovada não conta", () => {
  const atOrigin = vehicle("AGUARDANDO_NOTA", "parado-aguardando-carga");
  const review = manualTargetByCode("INVOICE_REVIEW");
  assert.deepEqual(manualMoveRequirements(atOrigin, review, []).missingDocuments, ["nota_fiscal"]);
  assert.deepEqual(
    manualMoveRequirements(atOrigin, review, [doc("nota_fiscal", "rejeitado")]).missingDocuments,
    ["nota_fiscal"],
  );
  assert.deepEqual(
    manualMoveRequirements(atOrigin, review, [doc("nota_fiscal", "em-conferencia", "outro")])
      .missingDocuments,
    ["nota_fiscal"],
    "nota de outro frete não vale",
  );
  assert.deepEqual(
    manualMoveRequirements(atOrigin, review, [doc("nota_fiscal", "em-conferencia")])
      .missingDocuments,
    [],
  );
});

test("CT-e só depois da nota aprovada", () => {
  const atOrigin = vehicle("AGUARDANDO_NOTA", "parado-aguardando-carga");
  const approved = manualTargetByCode("INVOICE_APPROVED");
  const inReview = manualMoveRequirements(atOrigin, approved, [
    doc("nota_fiscal", "em-conferencia"),
  ]);
  assert.equal(inReview.invoiceApprovalRequired, true);
  assert.equal(
    manualMoveRequirements(atOrigin, approved, [doc("nota_fiscal", "aprovado")])
      .invoiceApprovalRequired,
    false,
  );

  const waitingCte = vehicle("NOTA_APROVADA_AG_CTE", "aguardando-cte");
  const delivery = manualTargetByCode("DELIVERY_ROUTE");
  const requirements = manualMoveRequirements(waitingCte, delivery, [
    doc("nota_fiscal", "aprovado"),
  ]);
  assert.deepEqual(requirements.missingDocuments, ["cte_mdfe"]);
  assert.deepEqual(
    manualMoveRequirements(waitingCte, delivery, [doc("nota_fiscal", "aprovado"), doc("cte")])
      .missingDocuments,
    [],
  );
});

test("concluir descarga pede canhoto e toneladas; voltar etapa não exige documento", () => {
  const atDestination = vehicle("ENTREGUE_AG_FINALIZACAO", "parado-descarregando");
  const completed = manualTargetByCode("DELIVERY_COMPLETED");
  const base = [doc("nota_fiscal", "aprovado"), doc("cte_mdfe")];
  const missing = manualMoveRequirements(atDestination, completed, base);
  assert.deepEqual(missing.missingDocuments, ["comprovante_descarga"]);
  assert.equal(missing.unloadedTonsRequired, true);
  assert.deepEqual(
    manualMoveRequirements(atDestination, completed, [...base, doc("canhoto")]).missingDocuments,
    [],
  );

  const back = manualMoveRequirements(atDestination, manualTargetByCode("DELIVERY_ROUTE"), []);
  assert.equal(back.backward, true);
  assert.deepEqual(back.missingDocuments, []);
  assert.equal(back.unloadedTonsRequired, false);
});

test("próximo passo do motorista registrado pela Central", () => {
  assert.equal(
    nextDriverStepTarget(vehicle("DISPONIVEL", "aguardando-motorista"))?.code,
    "LOADING_ROUTE",
  );
  assert.equal(
    nextDriverStepTarget(vehicle("CTE_GERADA_AG_CONFIRMACAO_MOTORISTA", "aguardando-confirmacao"))
      ?.code,
    "DELIVERY_ROUTE",
  );
  assert.equal(
    nextDriverStepTarget(vehicle("ENTREGUE_AG_FINALIZACAO", "parado-descarregando"))?.code,
    "DELIVERY_COMPLETED",
  );
  // Nota, aprovação e CT-e são ações da Central, com botão próprio.
  assert.equal(nextDriverStepTarget(vehicle("AGUARDANDO_NOTA", "parado-aguardando-carga")), null);
  assert.equal(nextDriverStepTarget(vehicle("NOTA_APROVADA_AG_CTE", "aguardando-cte")), null);
  // Depois da descarga quem decide é a Central (retorno ou novo frete).
  assert.equal(
    nextDriverStepTarget(vehicle("ENTREGA_FINALIZADA", "parado-aguardando-comando")),
    null,
  );
  assert.equal(
    nextDriverStepTarget({ freightStage: "DISPONIVEL", status: "disponivel-patio" } as Vehicle),
    null,
    "sem frete não há passo",
  );
});

test("mensagens do banco viram texto para o operador", () => {
  assert.equal(
    manualMoveErrorMessage("MANUAL_MOVE_CTE_REQUIRED"),
    "Anexe o CT-e/MDF-e deste frete antes de avançar.",
  );
  assert.equal(manualMoveErrorMessage("outra falha"), "outra falha");
  // Erro do Supabase chega como objeto com message, não como Error.
  assert.equal(
    freightCreationErrorMessage({ message: "FREIGHT_VEHICLE_BUSY", code: "P0001" }),
    "Este veículo já tem um frete ativo. Encerre-o ou use o tiro longo para adicionar fretes.",
  );
  assert.equal(
    freightCreationErrorMessage(new Error("FREIGHT_FIXED_VALUE_REQUIRED")),
    "Informe o valor do frete.",
  );
  assert.equal(freightCreationErrorMessage(new Error("timeout")), null);
});

test("descarga concluída aguarda comando da Central, sem marcar retorno", async () => {
  assert.equal(freightStageById("ENTREGA_FINALIZADA").legacyStatus, "parado-aguardando-comando");
  const calls: Array<[string, VehicleStatus, VehicleFreightStage | undefined]> = [];
  await advanceFreightStage({
    demand: {
      id: "v1",
      code: "FRT",
      stage: { id: "ENTREGUE_AG_FINALIZACAO" },
      status: "parado-descarregando",
      city: "",
      state: "",
      documents: {},
    },
    setVehicleStatus: async (id, status, stage) => {
      calls.push([id, status, stage]);
    },
  });
  assert.deepEqual(calls, [["v1", "parado-aguardando-comando", "ENTREGA_FINALIZADA"]]);
});

test("banco sem a função nova avança pelo caminho antigo com o motivo no evento", () => {
  assert.deepEqual(
    legacyManualMoveStatus({
      targetCode: "DELIVERY_COMPLETED",
      reason: " Destinatário confirmou ",
      informationSource: "destinatario",
      unloadedTons: 30,
    }),
    {
      status: "parado-aguardando-comando",
      freightStage: "ENTREGA_FINALIZADA",
      description:
        "Etapa ajustada pela expedição: Descarga concluída, aguardando comando. Motivo: Destinatário confirmou (fonte: destinatario). Toneladas informadas: 30.",
    },
  );
});
