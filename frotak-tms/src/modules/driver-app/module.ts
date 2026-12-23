import type { TmsModule } from "@/modules/types";

// Sem rotas proprias no TMS: o app do motorista e o frotak-motorista, servido no mesmo endereco
// do cliente em /app-motorista. O bloqueio fica no banco (private.current_driver responde
// MODULE_DISABLED:driver_app) e na criacao de acesso do motorista.
export const driverAppModule: TmsModule = {
  code: "driver_app",
  label: "App Motorista",
  paths: [],
};
