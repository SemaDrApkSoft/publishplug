import { PACKAGES } from "./pricing";

export const EDITING_SERVICES = {
  edit_developmental: "Developmental editing",
  edit_line: "Line editing",
  edit_copy: "Copy editing",
  proofreading: "Proofreading",
} as const;

export type EditingService = keyof typeof EDITING_SERVICES;
export type EditingDecision = "approved" | "changes";

export type EditedManuscript = {
  id: string;
  project_id: string;
  service_code: EditingService;
  version: number;
  file_name: string;
  storage_path: string;
  delivery_note: string;
  status: "pending" | EditingDecision;
  review_note: string | null;
  delivered_at: string;
  delivered_by: string;
  reviewed_at: string | null;
};

export function orderedEditingServices(orders: { service_code: string; status: string }[]) {
  const paid = new Set(
    orders.filter((order) => order.status !== "quoted").map((order) => order.service_code),
  );
  for (const pkg of Object.values(PACKAGES)) {
    if (paid.has(pkg.serviceCode)) for (const service of pkg.includes) paid.add(service);
  }
  return (Object.keys(EDITING_SERVICES) as EditingService[]).filter((code) => paid.has(code));
}

export function editingStatus(delivery?: EditedManuscript) {
  if (!delivery) return "Awaiting delivery";
  if (delivery.status === "pending") return "Awaiting author review";
  return delivery.status === "changes" ? "Changes requested" : "Approved";
}
