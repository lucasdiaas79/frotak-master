// Enderecos e pastas do ambiente de teste do SmartFlow, usados pelo serve.mjs e pelo run.mjs.
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

export const repo = path.resolve(here, "../..");
export const qaRoot = process.env.SMARTFLOW_QA_DIR ?? path.resolve(repo, "../smartflow-qa");
export const stackDir = process.env.SMARTFLOW_STACK_DIR ?? path.join(qaRoot, "stack");
export const logDir = process.env.SMARTFLOW_LOG_DIR ?? path.join(qaRoot, "logs");
export const container = "supabase_db_frotak-sf";

// 575xx: longe das portas do desenvolvimento (3001 a 3003, 54321) e das outras pilhas locais.
export const ports = { proxy: 57580, agent: 57590, tms: 57532, motorista: 57533, api: 57521 };
export const agentToken = "smartflow-e2e";
export const apiUrl = `http://127.0.0.1:${ports.api}`;
export const clientHost = (slug) => `${slug}.localhost:${ports.proxy}`;
export const clientUrl = (slug) => `http://${clientHost(slug)}`;
export const password = "SmartFlow#2026";
