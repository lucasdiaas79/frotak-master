// Migracao de um cliente do servidor antigo (banco unico, todas as empresas juntas) para o banco
// proprio dele. O operador sobe o dump, o servidor de bancos le, o operador escolhe a empresa e so os
// dados dela entram no cliente. Regras puras: sem rede, sem banco.

export type LegacyImportStatus =
  "uploading" | "analyzing" | "analyzed" | "applying" | "done" | "failed" | "expired";

export type LegacyTenant = {
  id: string;
  slug: string | null;
  name: string;
  cnpj: string | null;
  status: string | null;
  counts: Record<string, number>;
  users: number;
};

export type LegacyAnalysis = {
  format: string;
  tenants: LegacyTenant[];
  tables: number;
  rows: number;
  usersInFile: number;
  warnings: string[];
  seconds: number | null;
};

export type LegacyImportResult = {
  legacyTenantId: string;
  imported: Record<string, number>;
  merged: Record<string, number>;
  orphans: Record<string, number>;
  skippedTables: string[];
  finishedAt: string | null;
  seconds: number | null;
};

export type LegacyImportJob = {
  id: string;
  status: LegacyImportStatus;
  stage: string | null;
  fileName: string;
  size: number;
  received: number;
  createdAt: string | null;
  updatedAt: string | null;
  actor: string | null;
  error: string | null;
  analysis: LegacyAnalysis | null;
  result: LegacyImportResult | null;
  legacyTenantId: string | null;
  legacyTenantName: string | null;
};

export type LegacyImportState = {
  /** Banco unico nao tem para onde migrar: a importacao so existe no banco por cliente. */
  supported: boolean;
  job: LegacyImportJob | null;
};

/** Tamanho de cada parte enviada do navegador ao servidor (o agente aceita ate 8 MB). */
export const LEGACY_CHUNK_BYTES = 4 * 1024 * 1024;
export const LEGACY_MAX_BYTES = 20 * 1024 ** 3;
export const legacyDumpAccept = ".sql,.gz,.dump,.backup,.json";

const runningStatuses: LegacyImportStatus[] = ["analyzing", "applying"];

export function isImportRunning(job: LegacyImportJob | null) {
  return Boolean(job && runningStatuses.includes(job.status));
}

/** Mensagem de erro do arquivo escolhido, ou null se ele pode seguir. */
export function validateDumpFile(name: string, size: number): string | null {
  const lower = name.trim().toLowerCase();
  if (!lower) return "Escolha o arquivo do dump.";
  if (!/\.(sql|sql\.gz|gz|dump|backup|json)$/.test(lower)) {
    return "Use o dump do banco antigo em .sql, .sql.gz ou .dump, ou a exportação de cadastros em .json.";
  }
  if (!Number.isFinite(size) || size <= 0) return "O arquivo está vazio.";
  if (size > LEGACY_MAX_BYTES) return "O arquivo passa de 20 GB.";
  return null;
}

function digits(value: string | null | undefined) {
  return (value ?? "").replace(/\D/g, "");
}

function plain(value: string | null | undefined) {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Empresa do dump que provavelmente e este cliente: mesmo CNPJ, depois mesmo identificador,
 * depois mesmo nome. Só sugere quando exatamente uma empresa bate.
 */
export function suggestLegacyTenant(
  tenants: LegacyTenant[],
  target: { slug?: string | null; cnpj?: string | null; names?: Array<string | null | undefined> },
): string | null {
  const unique = (matches: LegacyTenant[]) => (matches.length === 1 ? matches[0].id : null);
  const cnpj = digits(target.cnpj);
  if (cnpj.length === 14) {
    const byCnpj = unique(tenants.filter((tenant) => digits(tenant.cnpj) === cnpj));
    if (byCnpj) return byCnpj;
  }
  const slug = (target.slug ?? "").trim().toLowerCase();
  if (slug) {
    const bySlug = unique(tenants.filter((tenant) => (tenant.slug ?? "").toLowerCase() === slug));
    if (bySlug) return bySlug;
  }
  const names = new Set((target.names ?? []).map(plain).filter(Boolean));
  if (names.size) {
    return unique(tenants.filter((tenant) => names.has(plain(tenant.name))));
  }
  return null;
}

export const legacyTableLabels: Record<string, string> = {
  vehicles: "Veículos",
  trailers: "Carretas",
  drivers: "Motoristas",
  freights: "Fretes",
  financial_documents: "Lançamentos financeiros",
  financial_settlements: "Baixas financeiras",
  fuel_records: "Abastecimentos",
  maintenance_orders: "Manutenções",
  fleet_events: "Ocorrências da frota",
  chart_of_accounts: "Plano de contas",
  cost_centers: "Centros de custo",
  workspace_memberships: "Acessos de usuários",
  workspace_roles: "Papéis",
  "auth.users": "Logins",
  profiles: "Perfis de usuário",
  audit_logs: "Histórico de auditoria",
  notifications: "Notificações",
};

export function tableLabel(table: string) {
  return legacyTableLabels[table] ?? table;
}

export type ResultLine = { table: string; label: string; rows: number };

function lines(values: Record<string, number>): ResultLine[] {
  return Object.entries(values)
    .filter(([, rows]) => rows > 0)
    .map(([table, rows]) => ({ table, label: tableLabel(table), rows }))
    .sort((a, b) => b.rows - a.rows || a.label.localeCompare(b.label));
}

/** Resumo do relatorio da importacao para a tela. */
export function summarizeResult(result: LegacyImportResult) {
  const imported = lines(result.imported);
  const merged = lines(result.merged);
  const orphans = lines(result.orphans);
  return {
    imported,
    merged,
    orphans,
    totalRows: imported.reduce((sum, line) => sum + line.rows, 0),
    logins: result.imported["auth.users"] ?? 0,
    orphanRows: orphans.reduce((sum, line) => sum + line.rows, 0),
  };
}

export function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toLocaleString("pt-BR", { maximumFractionDigits: unit ? 1 : 0 })} ${units[unit]}`;
}

export function uploadPercent(received: number, size: number) {
  if (!size) return 0;
  return Math.min(100, Math.floor((received / size) * 100));
}

export function statusLabel(job: LegacyImportJob) {
  switch (job.status) {
    case "uploading":
      return "Enviando o arquivo";
    case "analyzing":
      return job.stage ? `Lendo o arquivo: ${job.stage}` : "Lendo o arquivo";
    case "analyzed":
      return "Pronto para escolher a empresa";
    case "applying":
      return job.stage ? `Importando: ${job.stage}` : "Importando";
    case "done":
      return "Importação concluída";
    case "expired":
      return "Importação expirada";
    default:
      return "A última etapa falhou";
  }
}
