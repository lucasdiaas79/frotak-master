// Onda 0: prova que o ambiente de teste imita a VPS (cliente pelo endereco, banco do cliente,
// App Motorista no mesmo endereco) antes de qualquer funcionalidade do SmartFlow.
import { tmsRequest } from "../lib.mjs";

export const scenarios = [
  {
    id: "ambiente-tms",
    demands: [],
    title: "TMS abre pelo endereço do cliente, com o banco dele",
    criteria: [
      "O endereço do cliente entrega a configuração do banco do cliente",
      "Endereço desconhecido mostra Empresa não encontrada",
      "O dono entra com e-mail e senha e vê a frota do cliente",
    ],
    async run(t) {
      const config = await tmsRequest("sf-teste", "GET", "/frotak-client.js");
      t.check(
        config.status === 200 && config.text.includes('"slug":"sf-teste"'),
        "sf-teste.localhost entrega a configuração do cliente sf-teste",
        config.status,
      );
      const unknown = await tmsRequest("nao-existe", "GET", "/login");
      t.check(unknown.status === 404, "endereço desconhecido responde 404", unknown.status);

      const page = await t.open();
      await t.step("Endereço que não é de nenhum cliente");
      await t.goto("/login", { slug: "nao-existe" });
      await t.visible(page.getByText("Empresa não encontrada"), "mostra Empresa não encontrada");
      await t.shot("endereco-desconhecido");

      await t.step("Dono entra pelo endereço do cliente");
      await t.goto("/login");
      await t.visible(page.getByPlaceholder("E-mail"), "tela de login do cliente");
      await t.shot("login");
      await t.login("dono@smartflow.test");

      await t.step("Gestão de Frota com a frota da Serra Fiscal");
      await t.goto("/gestao-frota");
      await t.visible(page.getByText("SFA1A11"), "cavalo próprio SFA1A11 na tela");
      // Com o SmartFlow ligado (seed), o quadro separa Frota própria e Terceiros (demanda 01): o
      // cavalo de terceiro fica na aba Terceiros. Sem o modulo, nao ha abas e ele ja esta na tela.
      const thirdPartyTab = page.locator('[data-smartflow-segment="terceiros"]');
      const hasTabs = await thirdPartyTab
        .waitFor({ state: "visible", timeout: 15000 })
        .then(() => true)
        .catch(() => false);
      if (hasTabs) await thirdPartyTab.click();
      await t.visible(page.getByText("TRC4D44"), "cavalo de terceiro TRC4D44 na tela");
      await page.waitForTimeout(800);
      await t.shot("gestao-frota");
    },
  },
  {
    id: "ambiente-motorista",
    demands: [],
    title: "App Motorista abre no mesmo endereço do cliente",
    criteria: ["/app-motorista do cliente abre o App Motorista no celular"],
    async run(t) {
      const page = await t.open({ mobile: true });
      await t.step("App Motorista no celular");
      await t.goto("/app-motorista/");
      await page.waitForLoadState("networkidle").catch(() => undefined);
      const title = await page.title();
      t.check(page.url().includes("/app-motorista"), "ficou no endereço /app-motorista", page.url());
      t.log(`titulo: ${title}`);
      await page.waitForTimeout(800);
      await t.shot("app-motorista");
    },
  },
];
