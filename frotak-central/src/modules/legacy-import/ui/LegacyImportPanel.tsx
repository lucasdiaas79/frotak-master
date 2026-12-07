import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, DatabaseZap, FileUp, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { StatusPill } from "@/components/kit/ui-kit";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatDateTime, toEpoch } from "@/modules/control-panel/ui/format";
import { ErrorBlock, LoadingBlock } from "@/modules/control-panel/ui/shared";
import {
  formatBytes,
  isImportRunning,
  LEGACY_CHUNK_BYTES,
  legacyDumpAccept,
  statusLabel,
  suggestLegacyTenant,
  summarizeResult,
  tableLabel,
  uploadPercent,
  validateDumpFile,
  type LegacyImportJob,
  type LegacyImportState,
  type LegacyTenant,
} from "@/modules/legacy-import/domain/legacy-import";
import {
  analyzeLegacyImportFn,
  applyLegacyImportFn,
  discardLegacyImportFn,
  getLegacyImportFn,
  startLegacyImportFn,
  uploadLegacyChunkFn,
} from "@/modules/legacy-import/server";
import { CopyButton, Section } from "@/modules/tenants/ui/client-ui";

export type LegacyImportTarget = {
  tenantId: string;
  name: string;
  slug?: string | null;
  cnpj?: string | null;
  names?: Array<string | null | undefined>;
};

const DUMP_COMMAND =
  'pg_dump "postgresql://USUARIO:SENHA@HOST:5432/postgres" --data-only -n public -n auth -f frotak-antigo.sql && gzip frotak-antigo.sql';

function errorText(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function toBase64(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
    reader.onerror = () => reject(reader.error ?? new Error("Não foi possível ler o arquivo."));
    reader.readAsDataURL(blob);
  });
}

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function ProgressBar({ percent }: { percent: number }) {
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
      <div
        className="h-full rounded-full bg-primary transition-all"
        style={{ width: `${percent}%` }}
      />
    </div>
  );
}

function Notice({
  tone,
  children,
}: {
  tone: "warning" | "danger" | "info";
  children: React.ReactNode;
}) {
  const styles = {
    warning: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    danger: "border-destructive/40 bg-destructive/10 text-destructive",
    info: "border-border bg-background/40 text-muted-foreground",
  };
  return <div className={`rounded-xl border px-3 py-2 text-xs ${styles[tone]}`}>{children}</div>;
}

function FilePicker({
  file,
  onFile,
  disabled,
}: {
  file: File | null;
  onFile: (file: File | null) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input
        type="file"
        accept={legacyDumpAccept}
        disabled={disabled}
        className="max-w-sm rounded-xl"
        onChange={(event) => onFile(event.target.files?.[0] ?? null)}
      />
      {file ? (
        <span className="text-xs text-muted-foreground">
          {file.name} · {formatBytes(file.size)}
        </span>
      ) : null}
    </div>
  );
}

function DumpHelp() {
  return (
    <details className="rounded-xl border border-border bg-background/40 px-3 py-2 text-xs text-muted-foreground">
      <summary className="cursor-pointer font-medium text-foreground">
        Como gerar o dump do servidor antigo
      </summary>
      <div className="mt-2 space-y-2">
        <p>
          No servidor antigo (ou em qualquer máquina com acesso ao banco), gere só os dados dos
          esquemas <code>public</code> e <code>auth</code>. Vale também o dump completo.
        </p>
        <div className="flex items-start gap-1">
          <code className="block flex-1 break-all rounded-lg bg-muted px-2 py-1.5 text-[11px]">
            {DUMP_COMMAND}
          </code>
          <CopyButton value={DUMP_COMMAND} />
        </div>
        <p>
          Aceita .sql, .sql.gz e .dump (formato custom). O arquivo pode ter todas as empresas: só a
          escolhida entra neste cliente. Fotos e PDFs anexados não vêm pelo SQL. Também aceita a
          exportação de cadastros em .json (frotak-cadastros-json): entram os cadastros, e os logins
          chegam sem senha.
        </p>
      </div>
    </details>
  );
}

function TenantChoice({
  tenant,
  selected,
  suggested,
  onSelect,
}: {
  tenant: LegacyTenant;
  selected: boolean;
  suggested: boolean;
  onSelect: () => void;
}) {
  const facts = [
    `${tenant.counts.vehicles ?? 0} veículos`,
    `${tenant.counts.drivers ?? 0} motoristas`,
    `${tenant.counts.freights ?? 0} fretes`,
    `${tenant.users} usuários`,
  ];
  return (
    <button
      type="button"
      onClick={onSelect}
      className={`w-full rounded-xl border px-3 py-2 text-left transition ${
        selected
          ? "border-primary bg-primary/10"
          : "border-border bg-background/40 hover:border-primary/40"
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold">{tenant.name}</span>
        {suggested ? <StatusPill tone="info">parece ser este cliente</StatusPill> : null}
        {tenant.status && tenant.status !== "active" ? (
          <StatusPill tone="warning">{tenant.status}</StatusPill>
        ) : null}
      </div>
      <p className="text-[11px] text-muted-foreground">
        {[tenant.slug, tenant.cnpj ? `CNPJ ${tenant.cnpj}` : null].filter(Boolean).join(" · ")}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">{facts.join(" · ")}</p>
    </button>
  );
}

function ResultView({ job }: { job: LegacyImportJob }) {
  if (!job.result) return null;
  const summary = summarizeResult(job.result);
  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm">
        <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" />
        <div>
          <p className="font-semibold">
            {job.legacyTenantName ?? "Empresa"} importada:{" "}
            {summary.totalRows.toLocaleString("pt-BR")} linhas
          </p>
          <p className="text-xs text-muted-foreground">
            {summary.logins
              ? `${summary.logins} login(s) antigo(s) entram com a senha de antes.`
              : "Nenhum login novo veio do arquivo."}
            {job.result.finishedAt
              ? ` Concluída em ${formatDateTime(toEpoch(job.result.finishedAt))}.`
              : ""}
          </p>
        </div>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {summary.imported.map((line) => (
          <div
            key={line.table}
            className="flex items-center justify-between rounded-lg border border-border bg-background/40 px-3 py-1.5 text-xs"
          >
            <span>{line.label}</span>
            <span className="font-semibold">{line.rows.toLocaleString("pt-BR")}</span>
          </div>
        ))}
      </div>
      {summary.merged.length ? (
        <Notice tone="info">
          Já existiam no cliente novo e foram aproveitados (quem apontava para eles passou a apontar
          para os atuais): {summary.merged.map((line) => `${line.label} (${line.rows})`).join(", ")}
          .
        </Notice>
      ) : null}
      {summary.orphans.length ? (
        <Notice tone="warning">
          {summary.orphanRows} referência(s) apontavam para algo que não veio no arquivo (ex.:
          usuário da equipe antiga) e ficaram vazias ou foram descartadas:{" "}
          {summary.orphans.map((line) => `${tableLabel(line.table)} (${line.rows})`).join(", ")}.
        </Notice>
      ) : null}
      {job.result.skippedTables.length ? (
        <Notice tone="info">
          Tabelas do sistema antigo que não existem no novo: {job.result.skippedTables.join(", ")}.
        </Notice>
      ) : null}
      <Notice tone="info">
        Fotos e PDFs anexados no sistema antigo não vêm pelo SQL. Integrações (Sascar) e módulos são
        configurados no Central.
      </Notice>
    </div>
  );
}

export function LegacyImportPanel({
  target,
  initialFile = null,
  bare = false,
}: {
  target: LegacyImportTarget;
  /** Arquivo escolhido no "Novo cliente": o envio começa sozinho. */
  initialFile?: File | null;
  /** Sem a moldura de seção (dentro de um diálogo). */
  bare?: boolean;
}) {
  const { tenantId } = target;
  const queryClient = useQueryClient();
  const queryKey = useMemo(() => ["clients", "legacy-import", tenantId], [tenantId]);
  const query = useQuery({
    queryKey,
    queryFn: () => getLegacyImportFn({ data: { tenantId } }),
    refetchInterval: (current) =>
      isImportRunning(current.state.data?.job ?? null) ? 2_000 : false,
  });
  const [file, setFile] = useState<File | null>(initialFile);
  const [progress, setProgress] = useState<{ received: number; size: number } | null>(null);
  const [busy, setBusy] = useState<null | "upload" | "apply" | "discard" | "analyze">(null);
  const [choice, setChoice] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const alive = useRef(true);
  const autoStarted = useRef(false);

  const state: LegacyImportState | undefined = query.data;
  const job = state?.job ?? null;
  const analysisTenants = job?.analysis?.tenants;
  const tenants = useMemo(() => analysisTenants ?? [], [analysisTenants]);
  const namesKey = (target.names ?? []).filter(Boolean).join("|");
  const suggested = useMemo(
    () =>
      suggestLegacyTenant(tenants, {
        slug: target.slug,
        cnpj: target.cnpj,
        names: namesKey.split("|"),
      }),
    [tenants, target.slug, target.cnpj, namesKey],
  );
  const selected = choice ?? suggested;
  const selectedTenant = tenants.find((tenant) => tenant.id === selected) ?? null;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (busy !== "upload") return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  function setJob(next: LegacyImportJob | null) {
    queryClient.setQueryData<LegacyImportState>(queryKey, (current) => ({
      supported: current?.supported ?? true,
      job: next,
    }));
  }

  async function currentJob() {
    const fresh = await getLegacyImportFn({ data: { tenantId } });
    queryClient.setQueryData(queryKey, fresh);
    return fresh.job;
  }

  async function send(selectedFile: File) {
    const problem = validateDumpFile(selectedFile.name, selectedFile.size);
    if (problem) {
      toast.error(problem);
      return;
    }
    setBusy("upload");
    try {
      let current = await currentJob();
      const resumable =
        current?.status === "uploading" &&
        current.fileName === selectedFile.name &&
        current.size === selectedFile.size;
      if (!resumable) {
        current = await startLegacyImportFn({
          data: { tenantId, fileName: selectedFile.name, size: selectedFile.size },
        });
        setJob(current);
      }
      if (!current) throw new Error("Não foi possível começar o envio.");
      const importId = current.id;
      let offset = resumable ? current.received : 0;
      let failures = 0;
      setProgress({ received: offset, size: selectedFile.size });
      while (offset < selectedFile.size) {
        if (!alive.current) return;
        try {
          const data = await toBase64(selectedFile.slice(offset, offset + LEGACY_CHUNK_BYTES));
          const answer = await uploadLegacyChunkFn({ data: { tenantId, importId, offset, data } });
          offset = answer.received;
          failures = 0;
          setProgress({ received: offset, size: selectedFile.size });
        } catch (error) {
          failures += 1;
          if (failures > 4) throw error;
          await wait(1_500 * failures);
          // O servidor pode ter recebido a parte antes da falha: continua de onde ele está.
          const server = await currentJob().catch(() => null);
          if (server?.id === importId && server.status === "uploading") offset = server.received;
        }
      }
      setJob(await analyzeLegacyImportFn({ data: { tenantId, importId } }));
      toast.success("Arquivo enviado. Lendo as empresas do dump...");
    } catch (error) {
      toast.error(errorText(error, "Não foi possível enviar o arquivo."));
      await currentJob().catch(() => null);
    } finally {
      if (alive.current) {
        setBusy(null);
        setProgress(null);
      }
    }
  }

  useEffect(() => {
    if (!initialFile || autoStarted.current || !query.isSuccess) return;
    autoStarted.current = true;
    if (!query.data.supported) return;
    const existing = query.data.job;
    if (!existing || existing.status === "uploading") void send(initialFile);
    // send muda a cada render; o envio automatico roda uma vez so.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFile, query.isSuccess]);

  async function analyzeAgain() {
    if (!job) return;
    setBusy("analyze");
    try {
      setJob(await analyzeLegacyImportFn({ data: { tenantId, importId: job.id } }));
    } catch (error) {
      toast.error(errorText(error, "Não foi possível ler o arquivo."));
    } finally {
      setBusy(null);
    }
  }

  async function apply() {
    if (!job || !selectedTenant) return;
    setBusy("apply");
    try {
      setJob(
        await applyLegacyImportFn({
          data: { tenantId, importId: job.id, legacyTenantId: selectedTenant.id },
        }),
      );
      setConfirmOpen(false);
      toast.success(`Importando ${selectedTenant.name}...`);
    } catch (error) {
      toast.error(errorText(error, "Não foi possível começar a importação."));
    } finally {
      setBusy(null);
    }
  }

  async function discard() {
    if (!job) return;
    setBusy("discard");
    try {
      await discardLegacyImportFn({ data: { tenantId, importId: job.id } });
      setJob(null);
      setFile(null);
      setChoice(null);
    } catch (error) {
      toast.error(errorText(error, "Não foi possível descartar."));
    } finally {
      setBusy(null);
    }
  }

  let body: React.ReactNode;
  if (query.isLoading) {
    body = <LoadingBlock label="Carregando a migração..." />;
  } else if (query.isError) {
    body = <ErrorBlock error={query.error} onRetry={() => void query.refetch()} />;
  } else if (!state?.supported) {
    body = (
      <Notice tone="info">
        A migração do servidor antigo só existe com banco por cliente (servidores novos).
      </Notice>
    );
  } else if (progress) {
    const percent = uploadPercent(progress.received, progress.size);
    body = (
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium">Enviando {file?.name ?? job?.fileName}</span>
          <span className="text-muted-foreground">
            {formatBytes(progress.received)} de {formatBytes(progress.size)} · {percent}%
          </span>
        </div>
        <ProgressBar percent={percent} />
        <p className="text-[11px] text-muted-foreground">
          Mantenha esta página aberta até o envio terminar. Se cair, escolha o mesmo arquivo de
          novo: o envio continua de onde parou.
        </p>
      </div>
    );
  } else if (job && isImportRunning(job)) {
    body = (
      <div className="flex items-center gap-2 rounded-xl border border-border bg-background/40 px-3 py-3 text-sm">
        <Loader2 className="size-4 animate-spin text-primary" />
        <div>
          <p className="font-medium">{statusLabel(job)}</p>
          <p className="text-[11px] text-muted-foreground">
            Roda no servidor de bancos: pode fechar esta página e voltar depois.
          </p>
        </div>
      </div>
    );
  } else if (job?.status === "done") {
    body = (
      <div className="space-y-3">
        <ResultView job={job} />
        <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void discard()}>
          Importar outro arquivo
        </Button>
      </div>
    );
  } else if (job?.analysis && (job.status === "analyzed" || job.status === "failed")) {
    const analysis = job.analysis;
    body = (
      <div className="space-y-3">
        {job.status === "failed" && job.error ? (
          <Notice tone="danger">
            A importação falhou e nada foi gravado: {job.error} Escolha de novo ou descarte o
            arquivo.
          </Notice>
        ) : null}
        <p className="text-xs text-muted-foreground">
          {job.fileName}: {analysis.tenants.length} empresa(s), {analysis.tables} tabelas,{" "}
          {analysis.rows.toLocaleString("pt-BR")} linhas, {analysis.usersInFile} logins. Escolha a
          empresa que vira <strong>{target.name}</strong>.
        </p>
        {analysis.warnings.map((warning) => (
          <Notice key={warning} tone="warning">
            {warning}
          </Notice>
        ))}
        <div className="grid max-h-80 gap-2 overflow-y-auto pr-1">
          {analysis.tenants.map((tenant) => (
            <TenantChoice
              key={tenant.id}
              tenant={tenant}
              selected={tenant.id === selected}
              suggested={tenant.id === suggested}
              onSelect={() => setChoice(tenant.id)}
            />
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={!selectedTenant || busy !== null}
            onClick={() => setConfirmOpen(true)}
          >
            <DatabaseZap className="size-4" />
            {selectedTenant ? `Importar ${selectedTenant.name}` : "Escolha uma empresa"}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={busy !== null}
            onClick={() => void discard()}
          >
            <Trash2 className="size-4" />
            Descartar arquivo
          </Button>
        </div>
      </div>
    );
  } else {
    const interrupted = job?.status === "uploading";
    const uploadDone = interrupted && job.received >= job.size && job.size > 0;
    body = (
      <div className="space-y-3">
        {job?.status === "failed" && job.error ? <Notice tone="danger">{job.error}</Notice> : null}
        {job?.status === "expired" ? <Notice tone="warning">{job.error}</Notice> : null}
        {interrupted && !uploadDone ? (
          <Notice tone="warning">
            O envio de {job.fileName} parou em {uploadPercent(job.received, job.size)}%. Escolha o
            mesmo arquivo para continuar.
          </Notice>
        ) : null}
        <FilePicker file={file} onFile={setFile} disabled={busy !== null} />
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={!file || busy !== null}
            onClick={() => file && void send(file)}
          >
            <FileUp className="size-4" />
            {interrupted ? "Continuar envio" : "Enviar e ler o arquivo"}
          </Button>
          {uploadDone || (job?.status === "failed" && !job.analysis && job.received >= job.size) ? (
            <Button
              variant="outline"
              size="sm"
              disabled={busy !== null}
              onClick={() => void analyzeAgain()}
            >
              Ler o arquivo
            </Button>
          ) : null}
          {job ? (
            <Button
              variant="outline"
              size="sm"
              disabled={busy !== null}
              onClick={() => void discard()}
            >
              <Trash2 className="size-4" />
              Descartar
            </Button>
          ) : null}
        </div>
        <DumpHelp />
      </div>
    );
  }

  const confirm = (
    <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Importar {selectedTenant?.name}?</DialogTitle>
          <DialogDescription>
            Os dados de {selectedTenant?.name} entram em {target.name} numa transação só: se algo
            falhar, nada é gravado.
          </DialogDescription>
        </DialogHeader>
        <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
          <li>Só as linhas desta empresa saem do arquivo; as outras empresas são ignoradas.</li>
          <li>
            O que o cliente novo já tem (papéis, plano de contas padrão, o administrador) é
            aproveitado, não duplicado.
          </li>
          <li>
            Usuários antigos entram com a senha de antes. O administrador criado agora continua
            dono.
          </li>
          <li>Plano, módulos e integrações continuam os do Central.</li>
        </ul>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => setConfirmOpen(false)}
            disabled={busy === "apply"}
          >
            Cancelar
          </Button>
          <Button onClick={() => void apply()} disabled={busy === "apply"}>
            {busy === "apply" ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <DatabaseZap className="size-4" />
            )}
            Importar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  if (bare) {
    return (
      <div className="space-y-3">
        {body}
        {confirm}
      </div>
    );
  }
  return (
    <Section
      title="Migração do servidor antigo"
      description="Envie o dump do banco antigo (todas as empresas juntas), escolha a empresa deste cliente e só os dados dela entram aqui."
      actions={
        job ? (
          <StatusPill
            tone={job.status === "done" ? "success" : job.status === "failed" ? "danger" : "info"}
          >
            {statusLabel(job)}
          </StatusPill>
        ) : (
          <StatusPill tone="neutral">Sem importação</StatusPill>
        )
      }
    >
      {body}
      {confirm}
    </Section>
  );
}
