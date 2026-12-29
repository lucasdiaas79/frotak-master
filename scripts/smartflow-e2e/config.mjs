// Enderecos e pastas do ambiente de teste do SmartFlow, usados pelo serve.mjs e pelo run.mjs.
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

export const repo = path.resolve(here, "../..");
export const qaRoot = process.env.SMARTFLOW_QA_DIR ?? path.resolve(repo, "../smartflow-qa");
export const stackDir = process.env.SMARTFLOW_STACK_DIR ?? path.join(qaRoot, "stack");
export const logDir = process.env.SMARTFLOW_LOG_DIR ?? path.join(qaRoot, "logs");
// Certificados A1 de teste (AC de teste, sem valor fora daqui) e a AC do simulador da ANTT.
export const certDir = path.join(qaRoot, "certs");
export const container = "supabase_db_frotak-sf";

// 575xx: longe das portas do desenvolvimento (3001 a 3003, 54321) e das outras pilhas locais.
export const ports = {
  proxy: 57580,
  agent: 57590,
  central: 57531,
  tms: 57532,
  motorista: 57533,
  api: 57521,
  focus: 57591,
  antt: 57592,
};
export const agentToken = "smartflow-e2e";
export const apiUrl = `http://127.0.0.1:${ports.api}`;
export const clientHost = (slug) => `${slug}.localhost:${ports.proxy}`;
export const clientUrl = (slug) => `http://${clientHost(slug)}`;
export const centralUrl = `http://127.0.0.1:${ports.central}`;
export const focusUrl = `http://127.0.0.1:${ports.focus}`;
// O certificado do simulador e para "localhost": o Central confere o nome do servidor.
export const anttUrl = `https://localhost:${ports.antt}/pefServices`;
export const password = "SmartFlow#2026";
// Chave de cifra so deste ambiente (32 bytes fixos): os envelopes do banco local abrem entre execucoes.
export const secretsKey = Buffer.alloc(32, 0x5f).toString("base64");
// Token da consulta agendada do CT-e (o agente da VPS usa o FROTAK_PUSH_CRON_TOKEN).
export const cronToken = "smartflow-e2e-cron";
// Intervalo do "agente" local que chama /api/smartflow/sync (na VPS, a cada minuto).
export const syncIntervalMs = Number(process.env.SMARTFLOW_SYNC_INTERVAL_MS ?? 4000);
