import type { TmsModule } from "@/modules/types";

// SmartFlow documental (docs/smartflow): NF-e, CT-e e MDF-e pela Focus NF, CIOT na ANTT, pacote
// do motorista e liberação da viagem, dentro da Central de Fretes. Opcional e desligado por
// padrão. Sem rotas próprias: as telas entram na Central de Fretes quando o módulo está ligado.
// O bloqueio de verdade fica no banco (MODULE_DISABLED:smartflow_docs) e nas rotas do servidor.
export const smartflowDocsModule: TmsModule = {
  code: "smartflow_docs",
  label: "SmartFlow documental",
  paths: [],
};
