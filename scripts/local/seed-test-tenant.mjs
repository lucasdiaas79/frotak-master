// Cria, no Supabase LOCAL, o operador do Master e um cliente (tenant) de teste.
// Recusa rodar se a URL nao for local. Chamado por scripts/local/new-test-tenant.ps1.
//
// Uso direto (com SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY do banco local no ambiente):
//   node scripts/local/seed-test-tenant.mjs --name "Transportes Teste" --slug teste-1
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const PRODUCTION_REF = "ujssyufhyvxfpfkwxdux";

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1 || index + 1 >= process.argv.length) return fallback;
  return process.argv[index + 1];
}

function slugify(value) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

const url = process.env.SUPABASE_URL?.trim();
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
if (!url || !serviceRoleKey) {
  console.error("Faltam SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY. Rode pelo npm run local:tenant.");
  process.exit(1);
}
const host = new URL(url).hostname;
if (url.includes(PRODUCTION_REF) || url.includes("supabase.co") || !["127.0.0.1", "localhost"].includes(host)) {
  console.error(`BLOQUEADO: ${url} nao e o Supabase local. Este script so cria tenants no banco local.`);
  process.exit(1);
}

const tradeName = arg("name", "Transportes Teste");
const slug = slugify(arg("slug", tradeName));
const ownerEmail = arg("email", `dono@${slug}.local`).toLowerCase();
const ownerPassword = arg("password", "Teste@12345");
const masterEmail = arg("master-email", "master@frotak.local").toLowerCase();
const masterPassword = arg("master-password", "Master@12345");
const clientUrl = arg("client-url", "http://localhost:5174");
const modules = arg("modules", "fleet_core,financial,frotak_tracking")
  .split(",")
  .map((code) => code.trim())
  .filter(Boolean);

async function loadCreateClient() {
  // Usa o supabase-js da raiz; se a raiz ainda nao tiver npm install, usa o do app do cliente.
  for (const base of [process.cwd(), resolve(process.cwd(), "central-dias-main")]) {
    try {
      const require = createRequire(resolve(base, "package.json"));
      return (await import(pathToFileURL(require.resolve("@supabase/supabase-js")).href)).createClient;
    } catch {
      // tenta o proximo
    }
  }
  throw new Error("Nao achei @supabase/supabase-js. Rode npm install na raiz do projeto.");
}

const createClient = await loadCreateClient();
const supabase = createClient(url, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function findUserByEmail(email) {
  for (let page = 1; page < 50; page += 1) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const user = data.users.find((item) => item.email?.toLowerCase() === email);
    if (user) return user;
    if (data.users.length < 1000) return null;
  }
  return null;
}

async function ensureUser(email, password, fullName) {
  const existing = await findUserByEmail(email);
  if (existing) {
    const { data, error } = await supabase.auth.admin.updateUserById(existing.id, {
      password,
      email_confirm: true,
      user_metadata: { ...(existing.user_metadata ?? {}), full_name: fullName },
    });
    if (error) throw error;
    return data.user;
  }
  const { data, error } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (error) throw error;
  return data.user;
}

async function ensureProfile(user, fullName) {
  const { error } = await supabase.from("profiles").upsert(
    { id: user.id, full_name: fullName, email: user.email.toLowerCase(), active: true, must_change_password: false },
    { onConflict: "id" },
  );
  if (error) throw error;
}

async function main() {
  console.log(`Supabase local: ${url}`);

  // 1. Operador do Master (super_admin), para entrar em http://localhost:5173 e criar clientes pela tela.
  const master = await ensureUser(masterEmail, masterPassword, "Operador Master (teste)");
  await ensureProfile(master, "Operador Master (teste)");
  {
    const { error } = await supabase
      .from("platform_users")
      .upsert({ user_id: master.id, platform_role: "super_admin", active: true }, { onConflict: "user_id" });
    if (error) throw error;
  }

  // 2. Cliente de teste, pelo mesmo RPC que o Master usa (provision_tenant).
  const { data: existing, error: existingError } = await supabase
    .from("tenants")
    .select("id, slug, workspaces(id, slug)")
    .eq("slug", slug)
    .maybeSingle();
  if (existingError) throw existingError;

  const owner = await ensureUser(ownerEmail, ownerPassword, `Dono ${tradeName}`);
  await ensureProfile(owner, `Dono ${tradeName}`);

  let tenantId = existing?.id;
  let workspaceId = existing?.workspaces?.[0]?.id;

  if (!tenantId) {
    const now = new Date();
    const endsAt = new Date(now);
    endsAt.setUTCFullYear(endsAt.getUTCFullYear() + 1);
    const { data, error } = await supabase.rpc("provision_tenant", {
      p_owner_user_id: owner.id,
      p_owner_full_name: `Dono ${tradeName}`,
      p_legal_name: `${tradeName} Ltda`,
      p_trade_name: tradeName,
      p_cnpj: null,
      p_tenant_slug: slug,
      p_workspace_name: tradeName,
      p_workspace_slug: slug,
      p_plan_code: "BASIC",
      p_starts_at: now.toISOString(),
      p_ends_at: endsAt.toISOString(),
      p_subscription_period: "Teste local",
      p_max_vehicles: 50,
      p_enabled_module_codes: modules,
      p_actor_user_id: master.id,
    });
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    tenantId = row?.tenant_id;
    workspaceId = row?.workspace_id;
    if (!tenantId || !workspaceId) throw new Error("provision_tenant nao devolveu os ids do cliente.");
  }

  {
    const { error } = await supabase
      .from("tenants")
      .update({ status: "active", settings: { clientUrl, test: true, localOnly: true } })
      .eq("id", tenantId);
    if (error) throw error;
  }

  console.log("");
  console.log(existing ? "Cliente de teste ja existia (senhas atualizadas):" : "Cliente de teste criado:");
  console.log(`  Cliente:   ${tradeName}  (slug ${slug})`);
  console.log(`  tenant_id: ${tenantId}`);
  console.log(`  workspace: ${workspaceId}`);
  console.log(`  Modulos:   ${modules.join(", ")}`);
  console.log("");
  console.log("Logins (so existem no banco local):");
  console.log(`  Master  http://localhost:5173  ${masterEmail} / ${masterPassword}  (pede 2FA na 1a vez)`);
  console.log(`  Cliente http://localhost:5174  ${ownerEmail} / ${ownerPassword}`);
}

main().catch((error) => {
  console.error("Falhou:", error?.message ?? error);
  process.exit(1);
});
