import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

declare global {
  var __supabaseClient: SupabaseClient | undefined;
}

// Singleton: reutiliza a mesma instância entre recarregamentos de módulo (HMR)
const supabase =
  globalThis.__supabaseClient ??
  createClient(supabaseUrl, supabaseAnonKey);

if (!globalThis.__supabaseClient) {
  globalThis.__supabaseClient = supabase;
}

export { supabase };
