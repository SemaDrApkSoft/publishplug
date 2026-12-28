export const BOOK_FORMATS = { paperback: "Paperback", hardcover: "Hardcover", ebook: "Ebook", audio: "Audiobook" } as const;
export const ISBN_STATUSES = { requested: "Requested", processing: "Processing", assigned: "Assigned" } as const;
export const STORE_STATUSES = { preparing: "Preparing", submitted: "Submitted", changes_requested: "Changes requested", live: "Live" } as const;
export const PUBLISHING_CHECKS = [
  { id: "metadata", label: "Title, author name and description confirmed" },
  { id: "rights", label: "Publishing rights and credits confirmed" },
  { id: "files", label: "Final files approved for the selected formats" },
  { id: "identifiers", label: "ISBNs and barcodes checked where required" },
  { id: "stores", label: "Store destinations and listing details confirmed" },
  { id: "proof", label: "Print proof or ebook preview checked" },
] as const;

const AI_DECLARATION_CHECK = { id: "ai_declaration", label: "AI use declared to stores" } as const;

export function publishingChecklist(aiAssisted: boolean) {
  return aiAssisted ? [...PUBLISHING_CHECKS, AI_DECLARATION_CHECK] : PUBLISHING_CHECKS;
}

export function normalizeIsbn(value: string): string | null {
  const digits = value.replace(/[\s-]/g, "");
  if (!/^(978|979)\d{10}$/.test(digits)) return null;
  const sum = [...digits].reduce((total, char, index) => total + Number(char) * (index % 2 === 0 ? 1 : 3), 0);
  return sum % 10 === 0 ? digits : null;
}

export function publishingChecks(value: unknown): Record<string, boolean> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(publishingChecklist(true).map(({ id }) => [id, Reflect.get(value, id) === true]));
}

export function publishingComplete(value: unknown, aiAssisted = false) {
  const checks = publishingChecks(value);
  return publishingChecklist(aiAssisted).every(({ id }) => checks[id] === true);
}