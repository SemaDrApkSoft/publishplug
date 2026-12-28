import type { SupabaseClient } from "@supabase/supabase-js";
import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database, Json, Tables } from "@/integrations/supabase/types";
import { PACKAGES, SOURCE_SERVICE, type PackageCode, type QuoteLine, type SourceType, type Tier } from "./pricing";
import type { DesignSampleType } from "./design";
import type { Stage } from "./stages";

export type Project = Tables<"projects">;
export type OrderRow = Tables<"orders"> & { additional_payment_id?: string | null; services: { name: string; pricing_type: string } | null };
export type Message = Tables<"messages">;
export type ProjectFile = Tables<"project_files"> & { design_type?: DesignSampleType | null };
export type Payment = Tables<"payments"> & { additional_checkout_id?: string | null };

export const myBooksQuery = queryOptions({
  queryKey: ["books"],
  refetchInterval: 10000,
  queryFn: async () => {
    const { data, error } = await supabase
      .from("projects")
      .select("*, orders(price, in_package)")
      .order("created_at", { ascending: false });
    if (error) throw error;
    return data;
  },
});

export const bookQuery = (id: string) =>
  queryOptions({
    queryKey: ["book", id],
    refetchInterval: 6000,
    queryFn: async () => {
      const [p, o, f, pay, print] = await Promise.all([
        supabase.from("projects").select("*").eq("id", id).maybeSingle(),
        supabase
          .from("orders")
          .select("*, services(name, pricing_type)")
          .eq("project_id", id)
          .order("in_package", { ascending: false })
          .order("created_at"),
        supabase.from("project_files").select("*").eq("project_id", id).order("created_at"),
        supabase.from("payments").select("*").eq("project_id", id).order("created_at", { ascending: false }),
        supabase.from("book_print_rates").select("*").eq("project_id", id).maybeSingle(),
      ]);
      if (p.error) throw p.error;
      if (o.error) throw o.error;
      if (f.error) throw f.error;
      if (pay.error) throw pay.error;
      if (print.error) throw print.error;
      return {
        project: p.data,
        orders: (o.data ?? []) as OrderRow[],
        files: f.data ?? [],
        payments: (pay.data ?? []) as Payment[],
        printRate: print.data,
      };
    },
  });

export const toNum = (v: number | string | null | undefined) => (v == null ? null : Number(v));

export interface BookDraft {
  title: string;
  subtitle: string;
  author_name: string;
  genre: string;
  language: string;
  trim_size: string;
  binding: "paperback" | "hardcover";
  paper: "white" | "cream";
  word_count: number;
  ai_assisted: boolean;
  source_type: SourceType;
  audio_hours: number;
  rights_confirmed: boolean;
  package: PackageCode | null;
  packageTier: Tier;
  extras: string[];
  /** Standard or Premium for each tiered extra. */
  tiers: Record<string, Tier>;
  isbnCount: number;
  storeCount: number;
  notes: string;
}

export const emptyDraft = (): BookDraft => ({
  title: "",
  subtitle: "",
  author_name: "",
  genre: "",
  language: "English",
  trim_size: "6x9",
  binding: "paperback",
  paper: "white",
  word_count: 50_000,
  ai_assisted: false,
  source_type: "manuscript",
  audio_hours: 0,
  rights_confirmed: false,
  package: "print",
  packageTier: "standard",
  extras: [],
  tiers: {},
  isbnCount: 1,
  storeCount: 2,
  notes: "",
});

/** Rebuild wizard state from a saved project and its quote lines. */
export function draftFromBook(project: Project, orders: OrderRow[]): BookDraft {
  const auto = SOURCE_SERVICE[project.source_type];
  const extras = orders.filter((o) => !o.in_package && o.service_code !== auto);
  const tiers: Record<string, Tier> = {};
  for (const o of extras) if (o.tier) tiers[o.service_code] = o.tier as Tier;
  const pkgCode = (project.package as PackageCode | null) ?? null;
  const qty = (code: string) => Number(extras.find((o) => o.service_code === code)?.quantity ?? 0);
  return {
    title: project.title,
    subtitle: project.subtitle ?? "",
    author_name: project.author_name ?? "",
    genre: project.genre ?? "",
    language: project.language,
    trim_size: project.trim_size,
    binding: project.binding as BookDraft["binding"],
    paper: project.paper as BookDraft["paper"],
    word_count: project.word_count,
    ai_assisted: project.ai_assisted,
    source_type: project.source_type,
    audio_hours: Number(project.audio_hours),
    rights_confirmed: project.rights_confirmed,
    package: pkgCode && PACKAGES[pkgCode] ? pkgCode : null,
    packageTier: (project.package_tier as Tier) ?? "standard",
    extras: extras.map((o) => o.service_code),
    tiers,
    isbnCount: qty("isbn_setup") || 1,
    storeCount: qty("distribution_setup") || 2,
    notes: project.notes ?? "",
  };
}

export async function saveBook(opts: {
  id?: string | undefined;
  draft: BookDraft;
  lines: QuoteLine[];
  pageCount: number;
  stage: Extract<Stage, "draft" | "quoted">;
}): Promise<string> {
  const { draft, lines, stage, pageCount } = opts;
  const row = {
    title: draft.title.trim(),
    subtitle: draft.subtitle.trim() || null,
    author_name: draft.author_name.trim() || null,
    genre: draft.genre || null,
    language: draft.language || "English",
    trim_size: draft.trim_size,
    binding: draft.binding,
    paper: draft.paper,
    word_count: Math.max(0, Math.round(draft.word_count || 0)),
    page_count_est: pageCount || null,
    ai_assisted: draft.ai_assisted,
    source_type: draft.source_type,
    audio_hours: Math.max(0, draft.audio_hours || 0),
    rights_confirmed: draft.rights_confirmed,
    package: draft.package,
    package_tier: draft.packageTier,
    notes: draft.notes.trim() || null,
    stage,
  };

  // Align this function signature with the SQL supplied for the managed database.
  type QuoteDatabase = Database & {
    public: {
      Functions: {
        save_book_quote: {
          Args: { book_id: string | null; details: Json; services: Json };
          Returns: string;
        };
      };
    };
  };
  const quoteClient = supabase as unknown as SupabaseClient<QuoteDatabase>;
  const { data, error } = await quoteClient.rpc("save_book_quote", {
    book_id: opts.id ?? null,
    details: row,
    services: lines.map((line) => ({
      service_code: line.code,
      quantity: line.quantity,
      tier: line.tier,
      in_package: line.inPackage,
    })),
  });
  if (error) throw new Error(error.message);
  if (!data) throw new Error("The book couldn't be saved.");
  return data;
}

export function hasStaffPrice(orders: { price: number | null; services: { pricing_type: string } | null }[]): boolean {
  return orders.some((order) => order.services?.pricing_type === "quote" && order.price !== null);
}
