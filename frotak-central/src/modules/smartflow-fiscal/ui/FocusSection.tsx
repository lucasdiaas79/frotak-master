import { useState } from "react";
import { KeyRound, PlugZap, Power, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { StatusPill } from "@/components/kit/ui-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Section } from "@/modules/tenants/ui/client-ui";
import {
  ENVIRONMENT_LABEL,
  FISCAL_ENVIRONMENTS,
  focusSecretKey,
  integrationGaps,
  integrationOf,
  integrationSummary,
  type FiscalEnvironment,
  type FiscalOverview,
} from "@/modules/smartflow-fiscal/domain/fiscal";
import {
  removeFiscalIntegrationFn,
  saveFocusTokenFn,
  setFiscalEnvironmentFn,
  setFiscalStatusFn,
  testFocusFn,
} from "@/modules/smartflow-fiscal/server";
import {
  EnvironmentSwitch,
  GapList,
  Notice,
  RemoveDialog,
  TestLine,
} from "@/modules/smartflow-fiscal/ui/fiscal-ui";
import { useFiscalAction, when } from "@/modules/smartflow-fiscal/ui/use-fiscal-action";

/** Focus NF: um token por ambiente, teste sem emitir e escolha do ambiente (demanda 05). */
export function FocusSection({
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
  const integration = integrationOf(overview, "focus_nfe");
  const environment = integration?.environment ?? "homologacao";
  const summary = integrationSummary(integration);
  const gaps = integrationGaps(overview, "focus_nfe");
  const active = integration?.status === "active";
  const [tokens, setTokens] = useState<Record<FiscalEnvironment, string>>({
    homologacao: "",
    producao: "",
  });
  const [confirmRemove, setConfirmRemove] = useState(false);
  const { busy, run } = useFiscalAction();
  const disabled = !canOperate || busy !== null;

  async function saveToken(target: FiscalEnvironment) {
    const saved = await run(
      `token-${target}`,
      () => saveFocusTokenFn({ data: { tenantId, environment: target, token: tokens[target] } }),
      "Não foi possível gravar o token.",
    );
    if (!saved) return;
    onOverview(saved);
    setTokens((previous) => ({ ...previous, [target]: "" }));
    toast.success(`Token de ${ENVIRONMENT_LABEL[target].toLowerCase()} gravado. Teste a conexão.`);
  }

  async function test(target: FiscalEnvironment) {
    const result = await run(
      `test-${target}`,
      () => testFocusFn({ data: { tenantId, environment: target } }),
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
          data: { tenantId, provider: "focus_nfe", environment: next, confirmProduction },
        }),
      "Não foi possível trocar o ambiente.",
    );
    if (!saved) return;
    onOverview(saved);
    const after = integrationOf(saved, "focus_nfe");
    toast.success(
      active && after?.status !== "active"
        ? `Ambiente trocado para ${ENVIRONMENT_LABEL[next].toLowerCase()}. A integração ficou desativada até passar no teste deste ambiente.`
        : `Ambiente trocado para ${ENVIRONMENT_LABEL[next].toLowerCase()}.`,
    );
  }

  async function setStatus(status: "active" | "inactive") {
    const saved = await run(
      "status",
      () => setFiscalStatusFn({ data: { tenantId, provider: "focus_nfe", status } }),
      "Não foi possível mudar a situação.",
    );
    if (!saved) return;
    onOverview(saved);
    toast.success(status === "active" ? "Focus NF ativa para emitir." : "Focus NF desativada.");
  }

  async function remove() {
    const saved = await run(
      "remove",
      () => removeFiscalIntegrationFn({ data: { tenantId, provider: "focus_nfe" } }),
      "Não foi possível remover.",
    );
    setConfirmRemove(false);
    if (!saved) return;
    onOverview(saved);
    toast.success("Focus NF removida. Os tokens foram apagados do banco do cliente.");
  }

  return (
    <Section
      title="Focus NF · CT-e e MDF-e"
      description="Um token por ambiente, gravado cifrado no banco do cliente. O teste consulta um documento que não existe: nada é emitido nem cobrado."
      actions={
        <StatusPill tone={summary.tone} dot>
          <span data-fiscal-status="focus_nfe">{summary.label}</span>
        </StatusPill>
      }
    >
      <div className="grid gap-4" data-fiscal-section="focus_nfe">
        <EnvironmentSwitch
          value={environment}
          disabled={disabled}
          section="focus_nfe"
          productionWarning="Em produção, cada CT-e e MDF-e autorizado tem validade fiscal e é cobrado pela Focus. Os testes e o token de homologação continuam gravados, mas a emissão passa a usar só o token de produção."
          onChange={(next, confirmProduction) => void switchEnvironment(next, confirmProduction)}
        />

        <div className="grid gap-3 lg:grid-cols-2">
          {FISCAL_ENVIRONMENTS.map((target) => {
            const stored = integration?.secretKeys.includes(focusSecretKey(target)) ?? false;
            const id = `focus-token-${target}`;
            return (
              <div
                key={target}
                className={
                  target === environment
                    ? "space-y-2 rounded-xl border border-primary/40 bg-background/40 p-3"
                    : "space-y-2 rounded-xl border border-border bg-background/40 p-3"
                }
                data-fiscal-token={target}
                data-stored={stored ? "true" : "false"}
              >
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor={id} className="flex items-center gap-1.5 text-xs font-semibold">
                    <KeyRound className="size-3.5" />
                    Token de {ENVIRONMENT_LABEL[target].toLowerCase()}
                  </Label>
                  <span className="text-[11px] text-muted-foreground">
                    {target === environment ? "em uso · " : ""}
                    {stored ? "gravado" : "não gravado"}
                  </span>
                </div>
                {canOperate ? (
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Input
                      id={id}
                      type="password"
                      autoComplete="new-password"
                      value={tokens[target]}
                      disabled={disabled}
                      placeholder={
                        stored ? "•••••••• (preencha só para trocar)" : "Cole o token da Focus"
                      }
                      onChange={(event) =>
                        setTokens((previous) => ({ ...previous, [target]: event.target.value }))
                      }
                      className="rounded-xl"
                      data-fiscal-token-input={target}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      disabled={disabled || !tokens[target].trim()}
                      onClick={() => void saveToken(target)}
                      data-fiscal-token-save={target}
                    >
                      {busy === `token-${target}` ? "Gravando..." : "Gravar"}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={disabled || !stored}
                      onClick={() => void test(target)}
                      data-fiscal-test-button={target}
                      data-section="focus_nfe"
                    >
                      <PlugZap className="size-4" />
                      {busy === `test-${target}` ? "Testando..." : "Testar"}
                    </Button>
                  </div>
                ) : null}
                <TestLine environment={target} test={integration?.tests[target]} />
              </div>
            );
          })}
        </div>

        {integration?.credentialsUpdatedAt ? (
          <p className="text-[11px] text-muted-foreground">
            Credenciais alteradas em{" "}
            {when(integration.credentialsUpdatedAt, integration.credentialsUpdatedBy)}. Os tokens
            não aparecem de novo: para trocar, cole o novo.
          </p>
        ) : null}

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
                data-section="focus_nfe"
              >
                {busy === "status" ? "Desativando..." : "Desativar"}
              </Button>
            ) : (
              <Button
                type="button"
                disabled={busy !== null || gaps.length > 0}
                onClick={() => void setStatus("active")}
                data-fiscal-status-button="active"
                data-section="focus_nfe"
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
        title="Remover a Focus NF deste cliente?"
        description="Os tokens dos dois ambientes e os testes são apagados do banco do cliente e a emissão de CT-e e MDF-e fica bloqueada. A ação fica na auditoria com o seu nome."
        onConfirm={() => void remove()}
      />
    </Section>
  );
}
