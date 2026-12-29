import { useRef, useState, type FormEvent } from "react";
import { FileKey2, PlugZap, Power, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { StatusPill } from "@/components/kit/ui-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDateTime, toEpoch } from "@/modules/control-panel/ui/format";
import { Section } from "@/modules/tenants/ui/client-ui";
import {
  ANTT_DEFAULT_BASE_URLS,
  ENVIRONMENT_LABEL,
  FISCAL_ENVIRONMENTS,
  certificateDaysLeft,
  formatCnpj,
  integrationGaps,
  integrationOf,
  integrationSummary,
  type FiscalEnvironment,
  type FiscalOverview,
  type IntegrationTest,
} from "@/modules/smartflow-fiscal/domain/fiscal";
import {
  removeFiscalIntegrationFn,
  setAnttBaseUrlFn,
  setFiscalEnvironmentFn,
  setFiscalStatusFn,
  testAnttFn,
  uploadAnttCertificateFn,
} from "@/modules/smartflow-fiscal/server";
import {
  EnvironmentSwitch,
  GapList,
  Notice,
  RemoveDialog,
  TestLine,
} from "@/modules/smartflow-fiscal/ui/fiscal-ui";
import { useFiscalAction } from "@/modules/smartflow-fiscal/ui/use-fiscal-action";

function readBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(new Error("Não deu para ler o arquivo."));
    reader.readAsDataURL(file);
  });
}

function AnttDetails({ test }: { test: IntegrationTest }) {
  const transporter = test.transporter;
  return (
    <div className="mt-2 space-y-2" data-antt-eligible={test.eligible ? "true" : "false"}>
      {transporter ? (
        <dl className="grid gap-x-4 gap-y-1 text-[11px] sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">Transportador</dt>
            <dd className="font-medium">{transporter.name || "—"}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">RNTRC</dt>
            <dd className="font-medium">
              {transporter.rntrc || "—"} · {transporter.rntrcActive ? "ativo" : "não ativo"}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Categoria</dt>
            <dd className="font-medium" data-antt-kind={transporter.kind}>
              {transporter.kind || "—"}
              {transporter.equiparadoTac ? " · equiparada ao TAC" : ""}
            </dd>
          </div>
          {test.fleet ? (
            <div>
              <dt className="text-muted-foreground">Frota própria no RNTRC</dt>
              <dd
                className="font-medium"
                data-antt-fleet={`${test.fleet.belonging.length}/${test.fleet.checked}`}
              >
                {test.fleet.belonging.length} de {test.fleet.checked} placa(s)
              </dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      <StatusPill tone={test.eligible ? "success" : "warning"} dot>
        {test.eligible ? "Pode gerar CIOT direto na ANTT" : "CIOT por uma IPEF (registro manual)"}
      </StatusPill>
      {test.reasons?.length ? (
        <ul className="list-disc space-y-0.5 pl-5 text-[11px]" data-antt-reasons>
          {test.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      ) : null}
      {test.warnings?.length ? (
        <ul
          className="list-disc space-y-0.5 pl-5 text-[11px] text-muted-foreground"
          data-antt-warnings
        >
          {test.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      ) : null}
      {test.protocol ? (
        <p className="text-[11px] text-muted-foreground">Protocolo da consulta: {test.protocol}</p>
      ) : null}
    </div>
  );
}

/** ANTT: certificado A1, endereco do DCS, teste de comunicacao e elegibilidade (demanda 06). */
export function AnttSection({
  tenantId,
  overview,
  canOperate,
  onOverview,
}: {
  tenantId: string;
  overview: FiscalOverview;
  canOperate: boolean;
  onOverview: (next: FiscalOverview) => void;
}) {
  const integration = integrationOf(overview, "antt_ciot");
  const environment = integration?.environment ?? "homologacao";
  const summary = integrationSummary(integration);
  const gaps = integrationGaps(overview, "antt_ciot");
  const active = integration?.status === "active";
  const certificate = integration?.certificate ?? null;
  const days = certificateDaysLeft(certificate);
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [urls, setUrls] = useState<Record<FiscalEnvironment, string>>({
    homologacao: integration?.baseUrls.homologacao ?? "",
    producao: integration?.baseUrls.producao ?? "",
  });
  const [confirmRemove, setConfirmRemove] = useState(false);
  const { busy, run } = useFiscalAction();
  const disabled = !canOperate || busy !== null;

  async function upload(event: FormEvent) {
    event.preventDefault();
    if (!file) {
      toast.error("Escolha o arquivo .pfx do certificado.");
      return;
    }
    const saved = await run(
      "certificate",
      async () =>
        uploadAnttCertificateFn({
          data: { tenantId, pfxBase64: await readBase64(file), password },
        }),
      "Não foi possível enviar o certificado.",
    );
    if (!saved) return;
    onOverview(saved);
    setFile(null);
    setPassword("");
    if (fileInput.current) fileInput.current.value = "";
    toast.success("Certificado conferido e gravado. Teste a comunicação com a ANTT.");
  }

  async function saveUrl(target: FiscalEnvironment) {
    const saved = await run(
      `url-${target}`,
      () => setAnttBaseUrlFn({ data: { tenantId, environment: target, url: urls[target] } }),
      "Não foi possível salvar o endereço.",
    );
    if (!saved) return;
    onOverview(saved);
    const stored = integrationOf(saved, "antt_ciot")?.baseUrls[target] ?? "";
    setUrls((previous) => ({ ...previous, [target]: stored ?? "" }));
    toast.success(stored ? "Endereço salvo. Teste de novo." : "Voltou ao endereço do DCS.");
  }

  async function test() {
    const result = await run(
      "test",
      () => testAnttFn({ data: { tenantId } }),
      "Não foi possível testar.",
    );
    if (!result) return;
    onOverview(result.overview);
    if (result.test.ok) toast.success(result.test.message);
    else toast.error(result.test.message);
  }

  async function switchEnvironment(next: FiscalEnvironment, confirmProduction: boolean) {
    const saved = await run(
      "environment",
      () =>
        setFiscalEnvironmentFn({
          data: { tenantId, provider: "antt_ciot", environment: next, confirmProduction },
        }),
      "Não foi possível trocar o ambiente.",
    );
    if (!saved) return;
    onOverview(saved);
    toast.success(`Ambiente trocado para ${ENVIRONMENT_LABEL[next].toLowerCase()}.`);
  }

  async function setStatus(status: "active" | "inactive") {
    const saved = await run(
      "status",
      () => setFiscalStatusFn({ data: { tenantId, provider: "antt_ciot", status } }),
      "Não foi possível mudar a situação.",
    );
    if (!saved) return;
    onOverview(saved);
    toast.success(status === "active" ? "CIOT direto ativo." : "CIOT direto desativado.");
  }

  async function remove() {
    const saved = await run(
      "remove",
      () => removeFiscalIntegrationFn({ data: { tenantId, provider: "antt_ciot" } }),
      "Não foi possível remover.",
    );
    setConfirmRemove(false);
    if (!saved) return;
    onOverview(saved);
    setUrls({ homologacao: "", producao: "" });
    toast.success("Integração ANTT removida. O certificado foi apagado do banco do cliente.");
  }

  return (
    <Section
      title="ANTT · CIOT direto"
      description="Para a ETC que gera o CIOT direto nos web services da ANTT (DCS PEF). Autenticação por certificado A1 ICP-Brasil (e-CNPJ), por TLS mútuo. O certificado fica cifrado no banco do cliente."
      actions={
        <StatusPill tone={summary.tone} dot>
          <span data-fiscal-status="antt_ciot">{summary.label}</span>
        </StatusPill>
      }
    >
      <div className="grid gap-4" data-fiscal-section="antt_ciot">
        <EnvironmentSwitch
          value={environment}
          disabled={disabled}
          section="antt_ciot"
          productionWarning="Em produção, cada CIOT declarado vale perante a ANTT. A ANTT só libera produção depois da homologação aprovada; o mesmo certificado serve aos dois ambientes."
          onChange={(next, confirmProduction) => void switchEnvironment(next, confirmProduction)}
        />

        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-2 rounded-xl border border-border bg-background/40 p-3">
            <p className="flex items-center gap-1.5 text-xs font-semibold">
              <ShieldCheck className="size-3.5" />
              Certificado A1
            </p>
            {certificate ? (
              <div
                className="space-y-1 text-[11px]"
                data-antt-certificate={certificate.sha256.slice(0, 16)}
              >
                <p>
                  <strong>e-CNPJ {formatCnpj(certificate.cnpj)}</strong> · vence em{" "}
                  {formatDateTime(toEpoch(certificate.notAfter))}
                  {days !== null ? (days < 0 ? " (vencido)" : ` (${days} dia(s))`) : ""}
                </p>
                <p className="break-words text-muted-foreground">{certificate.subject}</p>
                <p className="break-words text-muted-foreground">
                  Emitido por {certificate.issuer}
                </p>
                <p className="font-mono text-muted-foreground">
                  SHA-256 {certificate.sha256.slice(0, 32)}…
                </p>
                {days !== null && days < 0 ? (
                  <Notice tone="danger">Certificado vencido: o CIOT direto está bloqueado.</Notice>
                ) : days !== null && days <= 30 ? (
                  <Notice tone="warning">
                    Vence em {days} dia(s). Peça ao cliente o certificado renovado.
                  </Notice>
                ) : null}
              </div>
            ) : (
              <p className="text-[11px] text-muted-foreground">Nenhum certificado enviado.</p>
            )}
            {canOperate ? (
              <form onSubmit={(event) => void upload(event)} className="grid gap-2 pt-1">
                <div>
                  <Label htmlFor="antt-pfx" className="text-xs">
                    Arquivo .pfx ou .p12
                  </Label>
                  <Input
                    id="antt-pfx"
                    ref={fileInput}
                    type="file"
                    accept=".pfx,.p12,application/x-pkcs12"
                    disabled={disabled}
                    onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                    className="mt-1.5 rounded-xl"
                    data-antt-pfx
                  />
                </div>
                <div>
                  <Label htmlFor="antt-pfx-password" className="text-xs">
                    Senha do certificado
                  </Label>
                  <Input
                    id="antt-pfx-password"
                    type="password"
                    autoComplete="new-password"
                    value={password}
                    disabled={disabled}
                    onChange={(event) => setPassword(event.target.value)}
                    className="mt-1.5 rounded-xl"
                    data-antt-pfx-password
                  />
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    A senha só abre o arquivo agora e não é guardada.
                  </p>
                </div>
                <div className="flex justify-end">
                  <Button
                    type="submit"
                    variant="outline"
                    disabled={disabled || !file}
                    data-antt-upload
                  >
                    <FileKey2 className="size-4" />
                    {busy === "certificate"
                      ? "Conferindo..."
                      : certificate
                        ? "Trocar certificado"
                        : "Enviar certificado"}
                  </Button>
                </div>
              </form>
            ) : null}
          </div>

          <div className="space-y-2 rounded-xl border border-border bg-background/40 p-3">
            <p className="text-xs font-semibold">Endereços da ANTT</p>
            <p className="text-[11px] text-muted-foreground">
              O DCS manda pedir à ANTT o host e o contexto de cada ambiente. Vazio usa o endereço do
              DCS.
            </p>
            {FISCAL_ENVIRONMENTS.map((target) => (
              <div key={target}>
                <Label htmlFor={`antt-url-${target}`} className="text-xs">
                  {ENVIRONMENT_LABEL[target]}
                </Label>
                <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
                  <Input
                    id={`antt-url-${target}`}
                    value={urls[target]}
                    disabled={disabled}
                    placeholder={ANTT_DEFAULT_BASE_URLS[target]}
                    onChange={(event) =>
                      setUrls((previous) => ({ ...previous, [target]: event.target.value }))
                    }
                    className="rounded-xl font-mono text-xs"
                    data-antt-url={target}
                  />
                  {canOperate ? (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={disabled || urls[target] === (integration?.baseUrls[target] ?? "")}
                      onClick={() => void saveUrl(target)}
                      data-antt-url-save={target}
                    >
                      {busy === `url-${target}` ? "Salvando..." : "Salvar"}
                    </Button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold">
              Comunicação em {ENVIRONMENT_LABEL[environment].toLowerCase()}
            </p>
            {canOperate ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled || !certificate || !overview.emitter}
                onClick={() => void test()}
                data-fiscal-test-button={environment}
                data-section="antt_ciot"
              >
                <PlugZap className="size-4" />
                {busy === "test" ? "Consultando a ANTT..." : "Testar comunicação"}
              </Button>
            ) : null}
          </div>
          <p className="text-[11px] text-muted-foreground">
            O teste consulta a situação da empresa e das placas da frota própria. Nada é declarado.
          </p>
          <TestLine environment={environment} test={integration?.tests[environment]}>
            {integration?.tests[environment]?.ok ? (
              <AnttDetails test={integration.tests[environment] as IntegrationTest} />
            ) : null}
          </TestLine>
        </div>

        {active ? null : <GapList gaps={gaps} />}

        {canOperate ? (
          <div className="flex flex-wrap justify-end gap-2">
            {integration ? (
              <Button
                type="button"
                variant="outline"
                disabled={busy !== null}
                onClick={() => setConfirmRemove(true)}
              >
                <Trash2 className="size-4" />
                Remover
              </Button>
            ) : null}
            {active ? (
              <Button
                type="button"
                variant="outline"
                disabled={busy !== null}
                onClick={() => void setStatus("inactive")}
                data-fiscal-status-button="inactive"
                data-section="antt_ciot"
              >
                {busy === "status" ? "Desativando..." : "Desativar"}
              </Button>
            ) : (
              <Button
                type="button"
                disabled={busy !== null || gaps.length > 0}
                onClick={() => void setStatus("active")}
                data-fiscal-status-button="active"
                data-section="antt_ciot"
              >
                <Power className="size-4" />
                {busy === "status"
                  ? "Ativando..."
                  : `Ativar em ${ENVIRONMENT_LABEL[environment].toLowerCase()}`}
              </Button>
            )}
          </div>
        ) : (
          <Notice tone="info">
            Seu papel permite só consultar. Peça a um operador para alterar.
          </Notice>
        )}
      </div>

      <RemoveDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        busy={busy === "remove"}
        title="Remover a integração com a ANTT?"
        description="O certificado, os endereços e os testes são apagados do banco do cliente. Os fretes passam a pedir o CIOT por uma IPEF. A ação fica na auditoria com o seu nome."
        onConfirm={() => void remove()}
      />
    </Section>
  );
}
