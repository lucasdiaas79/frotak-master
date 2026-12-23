/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "true" no build da VPS: o banco vem do TMS do mesmo endereço (/frotak-client.js). */
  readonly VITE_FROTAK_MULTI_DB?: string;
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
