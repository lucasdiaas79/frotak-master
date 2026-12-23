import { createClient } from "@supabase/supabase-js";

// Banco por cliente (VPS): o app abre em <cliente>.frotak.com/app-motorista e o TMS do mesmo
// endereço entrega /frotak-client.js com o banco daquele cliente, antes do app carregar.
// Fora disso (desenvolvimento local), valem VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY.

type RuntimeClient = { slug: string; name: string | null; supabaseUrl: string; anonKey: string };

declare global {
  interface Window {
    __FROTAK_CLIENT__?: RuntimeClient;
  }
}

export const isClientDatabaseBuild = import.meta.env.VITE_FROTAK_MULTI_DB === "true";

export function runtimeClient() {
  return typeof window === "undefined" ? undefined : window.__FROTAK_CLIENT__;
}

const client = runtimeClient();
// Sem as chaves do cliente não há banco para conectar. Nunca cai no banco de outro cliente.
const supabaseUrl = isClientDatabaseBuild
  ? client?.supabaseUrl
  : (import.meta.env.VITE_SUPABASE_URL as string | undefined) || undefined;
const supabaseAnonKey = isClientDatabaseBuild
  ? client?.anonKey
  : (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) || undefined;
const fallbackSupabaseUrl = "http://127.0.0.1:54321";
const fallbackSupabaseAnonKey = "local-dev-anon-key";

// O TMS roda no mesmo endereço e guarda a sessão dele no mesmo navegador: chave própria para o
// login do motorista não derrubar o da equipe (nem o contrário).
export const supabaseAuthStorageKey = "frotak-motorista-auth";

export const supabase = createClient(
  supabaseUrl ?? fallbackSupabaseUrl,
  supabaseAnonKey ?? fallbackSupabaseAnonKey,
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storageKey: supabaseAuthStorageKey,
    },
  },
);

export function hasSupabaseConfig() {
  return Boolean(supabaseUrl && supabaseAnonKey);
}

/** Nome da transportadora do endereço aberto (banco por cliente), quando há. */
export function clientName() {
  return client?.name ?? null;
}
