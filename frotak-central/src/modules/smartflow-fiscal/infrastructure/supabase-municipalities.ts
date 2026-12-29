import type { SupabaseClient } from "@supabase/supabase-js";
import { nameKey, type Municipality } from "@/modules/smartflow-fiscal/domain/fiscal";
import type { MunicipalityDirectory } from "@/modules/smartflow-fiscal/application/ports";

/** Municipios do IBGE no banco do Central (a migracao cria a mesma tabela em todos os bancos). */
export class SupabaseMunicipalityDirectory implements MunicipalityDirectory {
  private readonly supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  async search(query: string, uf: string | null, limit: number): Promise<Municipality[]> {
    let request = this.supabase.from("ibge_municipalities").select("code, name, uf");
    if (/^\d{7}$/.test(query)) {
      request = request.eq("code", query);
    } else {
      const key = nameKey(query);
      if (!key) return [];
      // A chave so tem letras, numeros e espacos: nada escapa do ilike.
      request = request.ilike("name_key", `${key}%`);
    }
    if (uf) request = request.eq("uf", uf);
    const { data, error } = await request.order("name").limit(limit);
    if (error) throw new Error(error.message);
    return ((data ?? []) as Municipality[]).map((row) => ({
      code: String(row.code),
      name: String(row.name),
      uf: String(row.uf),
    }));
  }
}
