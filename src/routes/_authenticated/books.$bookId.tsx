import { InterviewConsents } from "@/components/books/interview-consents";
import { intervieweeConsentsQuery } from "@/lib/interview-consent";
import { manualPreview, receiptStorage } from "@/lib/manual-payments";
import { PaystackPaymentStatus } from "@/components/books/paystack-payment-status";
import { PaystackCheckoutDialog } from "@/components/books/paystack-checkout-dialog";
import { paystackPreview } from "@/lib/paystack-preview";
import { designChoicesQuery } from "@/lib/design-choices-data";
import { testCheckoutEnabled } from "@/lib/checkout-mode";
import { AddServices } from "@/components/books/additional-services";
import { EditingSummary, EditingWorkspace } from "@/components/books/editing-workspace";
import { orderedEditingServices } from "@/lib/editing";
import { editsQuery } from "@/lib/editing-data";
import { createFileRoute, Link, useLocation, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Suspense, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import {
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  Loader2,
  Lock,
  Pencil,
  Send,
  Trash2,
} from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { QuoteTable } from "@/components/books/quote-table";
import { StageBadge } from "@/components/books/stage-badge";
import { StageBar } from "@/components/books/stage-bar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { CheckoutDialog } from "@/components/books/checkout-dialog";
import { MessageThread } from "@/components/books/message-thread";
import { ProjectFiles } from "@/components/books/project-files";
import { StaffControls } from "@/components/books/staff-controls";
import { ManuscriptEditor } from "@/components/books/manuscript-editor";
import { BookBrief } from "@/components/books/book-brief";
import { NextSteps, type WorkspaceTab } from "@/components/books/next-steps";
import { briefQuery, manuscriptQuery, type FileKind } from "@/lib/workspace";
import { PrintPrep } from "@/components/books/print-prep";
import { PrintRunQuote } from "@/components/books/print-run-quote";
import { LaunchHub } from "@/components/books/launch-hub";
import { launchItemsQuery } from "@/lib/launch-data";
import { PublishingHub } from "@/components/books/publishing-hub";
import { publishingQuery } from "@/lib/publishing-data";
import { TranscriptWorkspace } from "@/components/books/transcript-workspace";
import { isTranscriptSource } from "@/lib/transcripts";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useIsStaff } from "@/lib/roles";
import { supabase } from "@/integrations/supabase/client";
import { bookQuery, hasStaffPrice, toNum, type OrderRow, type Project, type ProjectFile } from "@/lib/books";
import { SOURCE_OPTIONS, TRIM_SIZES } from "@/lib/catalog";
import { AUDIO_ADDON, AUDIO_ADDON_DELIVERABLES, PACKAGES, formatMoney, quoteTotals, type PackageCode } from "@/lib/pricing";
import { stageIndex, stageInfo } from "@/lib/stages";
import { canOpenDesign, waitingForFinalDesigns } from "@/lib/design";

export const Route = createFileRoute("/_authenticated/books/$bookId")({
  loader: ({ context, params }) => {
    void context.queryClient.prefetchQuery(manuscriptQuery(params.bookId));
    void context.queryClient.prefetchQuery(briefQuery(params.bookId));
    void context.queryClient.prefetchQuery(launchItemsQuery(params.bookId));
    void context.queryClient.prefetchQuery(publishingQuery(params.bookId));
    return context.queryClient.ensureQueryData(bookQuery(params.bookId));
  },
  head: () => ({
    meta: [
      { title: "Your book — Publish Plug" },
      { name: "description", content: "Quote, order and progress for your book." },
      { property: "og:title", content: "Your book — Publish Plug" },
      { property: "og:description", content: "Quote, order and progress for your book." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: BookPage,
});

const deletionFiles = z.array(z.object({
  bucket_id: z.enum(["project-files", "interview-consent", "manual-payment-receipts", "edited-manuscripts"]),
  object_path: z.string().min(1),
}));

function BookPage() {
  const { bookId } = Route.useParams();
  const { data } = useSuspenseQuery(bookQuery(bookId));
  const { user } = Route.useRouteContext();
  const isStaff = useIsStaff();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [payOpen, setPayOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [pendingRights, setPendingRights] = useState<boolean | null>(null);
  const [deletingBookId, setDeletingBookId] = useState<string | null>(null);
  const [deletionError, setDeletionError] = useState<string | null>(null);

  const checkoutPreview = useQuery({
    queryKey: ["paystack-preview", user.id, bookId],
    queryFn: () => paystackPreview(bookId),
  });
  const mode = checkoutPreview.data?.mode;
  const paystackEnabled = checkoutPreview.data?.enabled === true;
  const pendingCheckouts = checkoutPreview.data?.pending ?? [];
  const paymentStatus = new URLSearchParams(useLocation({ select: (location) => location.searchStr })).get("payment");
  const manual = useQuery({
    queryKey: ["manual-preview", user.id, bookId],
    queryFn: () => manualPreview(bookId),
    refetchInterval: 8000,
  });
  const manualEnabled = mode === "test" && manual.data?.enabled === true;
  const legacyCheckoutEnabled = mode === "test" && testCheckoutEnabled;
  const checkoutEnabled = legacyCheckoutEnabled || paystackEnabled || manualEnabled;
  const { project, orders, files, payments } = data;
  const interviewees = useQuery({
    ...intervieweeConsentsQuery(bookId),
    enabled: project?.source_type === "interview",
  });
  const consentRoster = interviewees.data ?? [];
  const consentReady = !interviewees.isError && consentRoster.length > 0 &&
    consentRoster.every((person) => !!person.form_path && !!person.signed_at);
  const firstPaymentPending = pendingCheckouts.some((checkout) => checkout.kind === "original") ||
    manual.data?.requests.some((request) => request.kind === "original" && request.decision === "pending");
  const payment = payments.find((receipt) => !receipt.additional_checkout_id && receipt.status === "succeeded");
  const paystackAddOnsEnabled = paystackEnabled && payment?.test_mode === (mode === "test");
  const manualAddOnsEnabled = manualEnabled && payment?.test_mode === true;
  const additionalPayments = payments.filter((receipt) => receipt.additional_checkout_id && receipt.status === "succeeded");
  if (!project) {
    return (
      <AppShell>
        <h1 className="text-3xl font-medium">Book not found</h1>
        <p className="mt-2 text-muted-foreground">It may have been deleted, or it belongs to another account.</p>
        <Button variant="outline" className="mt-6" asChild><Link to="/dashboard">Back to my books</Link></Button>
      </AppShell>
    );
  }

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["book", bookId] }),
      queryClient.invalidateQueries({ queryKey: ["books"] }),
      manual.refetch(),
    ]);

  const orderLine = (o: OrderRow) => ({
    key: o.id,
    name: o.services?.name ?? o.service_code,
    pricingType: o.services?.pricing_type ?? "flat",
    quantity: Number(o.quantity),
    tier: o.tier,
    unitPrice: toNum(o.unit_price),
    price: toNum(o.price),
    inPackage: o.in_package,
    printPages: o.print_page_count,
  });
  const lines = orders.filter((order) => !order.additional_payment_id).map(orderLine);
  const totals = quoteTotals(lines);
  const editable = project.stage === "draft" || project.stage === "quoted";
  const deleting = deletingBookId === bookId || !!project.deletion_started_at;
  const canDelete = editable && project.owner_id === user.id;
  const ordered = stageIndex(project.stage) >= stageIndex("ordered");
  const consentFiles = files.filter((f) => f.kind === "consent");
  const packageInfo = project.package ? PACKAGES[project.package as PackageCode] : undefined;
  const orderedDeliverables = [
    ...(packageInfo?.deliverables ?? []),
    ...(orders.some((order) => order.service_code === AUDIO_ADDON) ? AUDIO_ADDON_DELIVERABLES : []),
  ];
  const pendingNames = lines.filter((l) => l.price == null).map((l) => l.name);

  const gates = [
    project.source_type === "monograph" && {
      ok: project.rights_confirmed,
      label: project.rights_confirmed ? "Rights to the monograph confirmed" : "Confirm you hold the rights to the monograph",
    },
    project.source_type === "interview" && {
      ok: consentReady,
      label: consentReady ? "Every named interviewee has a signed form" : "Add every interviewee and upload one signed consent form per person",
    },
    totals.pendingQuotes > 0 && {
      ok: false,
      label: `Our team prices ${pendingNames.join(", ")} for you — we'll message you here once it's ready`,
    },
  ].filter(Boolean) as { ok: boolean; label: string }[];
  const canOrder = checkoutEnabled && project.owner_id === user.id && project.stage === "quoted" && orders.length > 0 && pendingRights === null && gates.every((g) => g.ok);
  const workspace = project.stage !== "draft" && (
    <Workspace
      key={ordered ? "ordered" : "quoted"}
      project={project}
      files={files}
      orders={orders}
      ordered={ordered}
      isStaff={isStaff}
      userId={user.id}
      onChange={refresh}
    />
  );

  async function updateProject(patch: Partial<Project>, key: string, success?: string) {
    setBusy(key);
    const { error } = await supabase.from("projects").update(patch).eq("id", bookId);
    setBusy(null);
    if (error) {
      toast.error(error.message);
      return false;
    }
    if (success) toast.success(success);
    await refresh();
    return true;
  }

  async function deleteBook() {
    if (!canDelete || busy === "delete") return;
    if (firstPaymentPending && !deleting) {
      toast.error("Resolve the pending first payment before deleting this book.");
      return;
    }
    if (!deleting && !window.confirm("Permanently delete this book and its private files?")) return;
    setBusy("delete");
    setDeletionError(null);
    try {
      const plan = await supabase.rpc("begin_draft_deletion", { p_book: bookId });
      if (plan.error) throw plan.error;
      setDeletingBookId(bookId);
      const pathsByBucket = new Map<string, string[]>();
      for (const { bucket_id, object_path } of deletionFiles.parse(plan.data)) {
        const paths = pathsByBucket.get(bucket_id) ?? [];
        paths.push(object_path);
        pathsByBucket.set(bucket_id, paths);
      }
      for (const [bucket, paths] of pathsByBucket) {
        for (let offset = 0; offset < paths.length; offset += 100) {
          const removed = await supabase.storage.from(bucket).remove(paths.slice(offset, offset + 100));
          if (removed.error) throw removed.error;
        }
      }
      const finish = await supabase.rpc("finish_draft_deletion", { p_book: bookId });
      if (finish.error) throw finish.error;
      await queryClient.invalidateQueries({ queryKey: ["books"] });
      toast.success("Book and private files deleted");
      await navigate({ to: "/dashboard" });
    } catch (error) {
      const message = error && typeof error === "object" && "message" in error
        ? String(error.message) : "Private file cleanup could not finish.";
      setDeletionError(message);
      toast.error(message);
      await queryClient.invalidateQueries({ queryKey: ["book", bookId] });
    } finally {
      setBusy(null);
    }
  }

  if (deleting) {
    return (
      <AppShell>
        <Link to="/dashboard" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
          <ArrowLeft className="h-4 w-4" /> My books
        </Link>
        <h1 className="mt-4 text-3xl font-medium">{project.title}</h1>
        <section className="mt-6 space-y-4 rounded-2xl border border-border bg-card p-6" aria-busy={busy === "delete"}>
          <h2 className="text-xl font-medium">Deletion in progress</h2>
          <p className="text-sm text-muted-foreground">
            The book stays here until its private files are removed. You can return to this page to finish.
          </p>
          {deletionError && <p role="alert" className="text-sm text-destructive">{deletionError}</p>}
          {canDelete && <Button variant="destructive" onClick={() => void deleteBook()} disabled={busy === "delete"}>
            {busy === "delete" ? <><Loader2 className="animate-spin" /> Deleting book</> : "Retry deletion"}
          </Button>}
        </section>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <Link to="/dashboard" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> My books
      </Link>

      <div className="mt-4 flex flex-col justify-between gap-4 md:flex-row md:items-end">
        <div>
          <StageBadge stage={project.stage} />
          <h1 className="mt-3 text-4xl font-medium md:text-5xl">{project.title}</h1>
          {project.subtitle && <p className="mt-1 text-lg text-muted-foreground">{project.subtitle}</p>}
        </div>
        {editable && (
          <div className="flex gap-2">
            {hasStaffPrice(orders) ? (
              <Button variant="outline" asChild><a href="#workspace">Discuss quote changes</a></Button>
            ) : (
              <Button variant="outline" asChild>
                <Link to="/books/new" search={{ draft: project.id }}><Pencil /> Edit</Link>
              </Button>
            )}
            {canDelete && <Button variant="ghost" size="icon" onClick={() => void deleteBook()} disabled={busy === "delete"} aria-label="Delete book">
              <Trash2 />
            </Button>}
          </div>
        )}
      </div>

      <section className="mt-8 rounded-3xl border border-border bg-card p-6 shadow-soft md:p-8">
        <StageBar stage={project.stage} />
        <p className="mt-6 rounded-xl bg-paper px-4 py-3 text-sm">
          <span className="font-semibold">Next step: </span>
          <span className="text-muted-foreground">{stageInfo(project.stage).next}</span>
        </p>
      </section>

      {ordered && workspace}

      <div className="mt-6 grid gap-6 lg:grid-cols-[1.5fr_1fr]">
        {/* Quote */}
        <section className="rounded-3xl border border-border bg-card p-6 shadow-soft md:p-8">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="text-2xl font-medium">{ordered ? "Original order" : "Quote & order summary"}</h2>
            {ordered && <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-success"><CheckCircle2 className="h-4 w-4" /> Paid</span>}
          </div>
          {project.stage === "quoted" && (
            <PrintRunQuote project={project} rate={data.printRate}
              line={orders.find((order) => order.service_code === "print_run")}
              isAuthor={user.id === project.owner_id} isStaff={isStaff}
              locked={firstPaymentPending || deleting} onChange={refresh} />
          )}
          <div className="mt-6">
            <QuoteTable
              lines={lines}
              packageName={packageInfo ? `${packageInfo.name} package` : null}
            />
          </div>

          {ordered && orderedDeliverables.length > 0 && (
            <details className="mt-6 rounded-xl bg-paper p-4 text-sm">
              <summary className="cursor-pointer font-semibold">Included in your package</summary>
              <ul className="mt-3 list-disc space-y-1 pl-5 text-muted-foreground">
                {orderedDeliverables.map((deliverable) => <li key={deliverable}>{deliverable}</li>)}
              </ul>
            </details>
          )}

          {payment && (
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-paper px-5 py-4 text-sm">
              <span className="flex items-center gap-2">
                <CreditCard className="h-4 w-4 text-brand-deep" />
                Paid {formatMoney(Number(payment.amount), 2)} via {payment.card_brand}{payment.payment_method !== "manual" && ` •••• ${payment.card_last4}`}
              </span>
              <span className="text-muted-foreground">
                {new Date(payment.created_at).toLocaleDateString(undefined, { dateStyle: "medium" })} · <span className="font-mono">{payment.reference}</span>
                {payment.test_mode && " · test"}
              </span>
            </div>
          )}

          {manual.data?.requests.map((proof) => (
            <div key={proof.id} className="mt-4 rounded-xl border p-3 text-sm">
              <span>{proof.kind === "original" ? "First order" : "Additional services"} · {proof.decision === "pending" ? "Bank transfer receipt awaiting review" : proof.decision === "approved" ? "Bank transfer confirmed" : "Replacement receipt requested"}</span>
              {proof.review_note && <p className="mt-1 text-muted-foreground">{proof.review_note}</p>}
              <button className="ml-2 underline" type="button" onClick={async () => {
                const { data, error } = await receiptStorage().createSignedUrl(proof.receipt_path, 60);
                if (error || !data) toast.error("The receipt could not be opened.");
                else window.open(data.signedUrl, "_blank", "noopener,noreferrer");
              }}>Open uploaded receipt</button>
            </div>
          ))}
          {paymentStatus === "paid" && <p role="status" className="mt-4 text-sm text-success">Paystack{mode === "live" ? "" : " test"} payment confirmed.</p>}
          {paymentStatus === "pending" && <p role="status" className="mt-4 text-sm">Paystack hasn’t confirmed this payment yet.</p>}
          {paymentStatus === "review" && <p role="alert" className="mt-4 text-sm text-destructive">Paystack reported a payment that needs team review. Please contact the team before paying again.</p>}
          {pendingCheckouts.map((checkout) => (
            <PaystackPaymentStatus key={checkout.id} bookId={bookId} userId={user.id} checkout={checkout} mode={mode} />
          ))}

          {ordered && payment && (
            <section className="mt-8 space-y-4 border-t border-border pt-6" aria-label="Additional services and receipts">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-xl font-medium">Additional services</h3>
                {(paystackAddOnsEnabled || manualAddOnsEnabled || legacyCheckoutEnabled) && project.owner_id === user.id && <AddServices key={bookId} bookId={bookId} title={project.title} onPaid={refresh} paystackEnabled={paystackAddOnsEnabled} manualEnabled={manualAddOnsEnabled} paystackMode={mode} />}
              </div>
              {additionalPayments.length === 0 && <p className="text-sm text-muted-foreground">No additional charges yet.</p>}
              {additionalPayments.map((receipt) => (
                <details key={receipt.id} className="rounded-xl border border-border p-4">
                  <summary className="cursor-pointer text-sm font-semibold">{formatMoney(Number(receipt.amount), 2)} · {receipt.reference}</summary>
                  <p className="mt-2 text-xs text-muted-foreground">
                    {new Date(receipt.created_at).toLocaleDateString(undefined, { dateStyle: "medium" })} · {receipt.card_brand}{receipt.payment_method !== "manual" && ` •••• ${receipt.card_last4}`}{receipt.test_mode && " · test"}
                  </p>
                  <QuoteTable lines={orders.filter((order) => order.additional_payment_id === receipt.id).map(orderLine)} />
                </details>
              ))}
            </section>
          )}

          {project.stage === "draft" && (
            <div className="mt-8 flex flex-col gap-3 rounded-2xl bg-paper p-5 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-muted-foreground">This is a draft. Request your quote when you're happy with it.</p>
              <Button variant="brand" onClick={() => updateProject({ stage: "quoted" }, "quote", "Quote requested")} disabled={busy === "quote" || orders.length === 0}>
                {busy === "quote" ? <Loader2 className="animate-spin" /> : <Send />} Request quote
              </Button>
            </div>
          )}

          {project.stage === "quoted" && (
            <div className="mt-8 space-y-4">
              {gates.length > 0 && (
                <ul className="space-y-2 rounded-2xl border border-border p-5 text-sm">
                  <li className="eyebrow mb-1">Before you order</li>
                  {gates.map((g) => (
                    <li key={g.label} className="flex items-center gap-2">
                      {g.ok ? <CheckCircle2 className="h-4 w-4 text-success" /> : <Lock className="h-4 w-4 text-muted-foreground" />}
                      <span className={g.ok ? "" : "text-muted-foreground"}>{g.label}</span>
                    </li>
                  ))}
                </ul>
              )}
              {project.source_type === "monograph" && (
                <label className="flex items-start gap-3 rounded-2xl bg-paper p-5 text-sm">
                  <Checkbox
                    checked={pendingRights ?? project.rights_confirmed}
                    disabled={pendingRights !== null}
                    onCheckedChange={async (value) => {
                      const confirmed = value === true;
                      setPendingRights(confirmed);
                      try {
                        await updateProject({ rights_confirmed: confirmed }, "rights");
                      } finally {
                        setPendingRights(null);
                      }
                    }}
                    className="mt-0.5"
                  />
                  <span><span className="font-semibold">I confirm I hold the rights to this monograph.</span> If it was published by a university press or journal, check your contract first.</span>
                </label>
              )}
              {project.source_type === "interview" && !consentReady && <a className="block text-sm underline" href="#interview-consent">Go to interviewee consent</a>}
              <Button variant="brand" size="xl" className="w-full" disabled={!canOrder} onClick={() => setPayOpen(true)}>
                <CreditCard /> Accept quote & place order
              </Button>
              {!checkoutEnabled && <p className="text-sm text-muted-foreground">Online payment is currently unavailable for this account.</p>}
              {!canOrder && gates.some((g) => !g.ok) && (
                <p role="status" className="flex items-start gap-2 rounded-xl bg-sun/20 px-4 py-3 text-sm">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    <span className="font-semibold">Why can't I order yet? </span>
                    {gates.filter((g) => !g.ok).map((g) => g.label).join(". ")}.
                  </span>
                </p>
              )}
            </div>
          )}
        </section>

        {/* Side */}
        <div className="space-y-6">
          {isStaff && <StaffControls key={project.stage} project={project} orders={orders} files={files} onChange={refresh} />}
          <section className="rounded-3xl border border-border bg-card p-6 shadow-soft">
            <h2 className="text-xl font-medium">Book details</h2>
            <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2.5 text-sm">
              <Detail k="Starting point" v={SOURCE_OPTIONS.find((o) => o.value === project.source_type)?.label} />
              <Detail k="Author" v={project.author_name} />
              <Detail k="Genre" v={project.genre} />
              <Detail k="Language" v={project.language} />
              <Detail k="Words" v={project.word_count.toLocaleString()} />
              {Number(project.audio_hours) > 0 && <Detail k="Audio" v={`${Number(project.audio_hours)} hours`} />}
              <Detail k="Pages (est.)" v={project.page_count_est?.toString()} />
              <Detail k="Trim size" v={TRIM_SIZES.find((t) => t.value === project.trim_size)?.label} />
              <Detail k="Binding" v={project.binding} />
              <Detail k="Paper" v={project.paper} />
              <Detail k="AI-assisted" v={project.ai_assisted ? "Yes — will be declared to stores" : "No"} />
            </dl>
            {project.notes && <p className="mt-4 rounded-xl bg-paper p-3 text-sm text-muted-foreground">{project.notes}</p>}
          </section>

          {project.source_type === "interview" && (
            <InterviewConsents bookId={project.id} authorId={project.owner_id} people={consentRoster} legacyFiles={consentFiles}
              canEdit={editable && project.owner_id === user.id && !firstPaymentPending}
              loading={interviewees.isPending} loadFailed={interviewees.isError}
              onRetry={() => void interviewees.refetch()} />
          )}
        </div>
      </div>

      {!ordered && workspace}

      {(paystackEnabled || manualEnabled) && <PaystackCheckoutDialog
        open={payOpen} onOpenChange={setPayOpen} bookId={project.id} title={project.title} total={totals.total}
        allowPaystack={paystackEnabled} allowManual={manualEnabled} paystackMode={mode} onSubmitted={() => { void refresh(); }}
      />}
      {!paystackEnabled && !manualEnabled && legacyCheckoutEnabled && <CheckoutDialog
        open={payOpen}
        onOpenChange={setPayOpen}
        projectId={project.id}
        title={project.title}
        total={totals.total}
        onPaid={refresh}
      />}
    </AppShell>
  );
}

function Workspace({
  project,
  files,
  orders,
  ordered,
  isStaff,
  userId,
  onChange,
}: {
  project: Project;
  files: ProjectFile[];
  orders: OrderRow[];
  ordered: boolean;
  isStaff: boolean;
  userId: string;
  onChange: () => Promise<unknown>;
}) {
  const queryClient = useQueryClient();
  const editingServices = orderedEditingServices(orders);
  const hasEditing = ordered && editingServices.length > 0;
  const { data: editingDeliveries, isError: editingFailed } = useQuery({
    ...editsQuery(project.id),
    enabled: hasEditing,
  });
  const canEditDeliveries = ["content", "design", "review"].includes(project.stage);

  async function refreshEditing() {
    await Promise.all([
      queryClient.invalidateQueries(editsQuery(project.id)),
      queryClient.invalidateQueries({ queryKey: ["messages", project.id] }),
      onChange(),
    ]);
  }

  const [tab, setTab] = useState<WorkspaceTab>(ordered ? "start" : "messages");
  const [uploadKind, setUploadKind] = useState<FileKind>();
  const [sourceFile, setSourceFile] = useState<ProjectFile>();
  const [manuscriptOpened, setManuscriptOpened] = useState(false);
  const designAvailable = canOpenDesign(files, isStaff);
  const { data: designChoices, isError: designChoicesFailed } = useQuery({
    ...designChoicesQuery(project.id),
    enabled: ordered && files.some((file) => file.kind === "design_sample"),
  });
  const choicesClosed = ["publishing", "launched"].includes(project.stage);
  const designWaiting = designChoices && !choicesClosed && waitingForFinalDesigns(designChoices, files);

  async function refreshDesignChoices() {
    await Promise.all([
      queryClient.invalidateQueries(designChoicesQuery(project.id)),
      queryClient.invalidateQueries({ queryKey: ["messages", project.id] }),
      onChange(),
    ]);
  }
  const { data: manuscript } = useQuery({ ...manuscriptQuery(project.id), enabled: ordered });
  const { data: brief } = useQuery({ ...briefQuery(project.id), enabled: ordered });
  const publishing = stageIndex(project.stage) >= stageIndex("publishing");
  const locked = !isStaff && publishing;
  const manuscriptLocked = !isStaff && stageIndex(project.stage) >= stageIndex("design");
  const isIdea = project.source_type === "idea";
  const hasTranscripts = isTranscriptSource(project.source_type);
  const paidPrintRun = orders.find((line) =>
    line.service_code === "print_run" && !line.additional_payment_id && line.status !== "quoted",
  );
  const hasPrint = Boolean(paidPrintRun) || project.package === "print" ||
    orders.some((line) => line.service_code === "interior_design");
  const hasLaunch = stageIndex(project.stage) >= stageIndex("design") &&
    (publishing || orders.some((line) => ["launch_plan", "book_website", "digital_marketing"].includes(line.service_code)));
  const loading = <div className="h-64 animate-pulse rounded-2xl bg-muted" />;
  const activeTab = (tab === "design" && !designAvailable) ||
    (tab === "editing" && !hasEditing) || (tab === "launch" && !hasLaunch) || (tab === "print" && !hasPrint) ||
    (tab === "publishing" && !publishing) ? "start" : tab;

  function selectTab(t: WorkspaceTab) {
    if (t === "manuscript") setManuscriptOpened(true);
    setTab(t);
  }

  function go(t: WorkspaceTab, kind?: FileKind) {
    if (kind) setUploadKind(kind);
    selectTab(t);
    document.getElementById("workspace")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <section id="workspace" className="mt-6 scroll-mt-6 rounded-3xl border border-border bg-card p-6 shadow-soft md:p-8">
      <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-baseline">
        <h2 className="text-2xl font-medium">Book workspace</h2>
        <p className="text-sm text-muted-foreground">
          {ordered ? "Write, share files and talk to the team working on your book." : "Questions about your quote? Message the team."}
        </p>
      </div>
      <Tabs value={activeTab} onValueChange={(v) => selectTab(v as WorkspaceTab)} className="mt-6">
        <TabsList className="h-auto flex-wrap justify-start">
          {ordered && <TabsTrigger value="start">Next steps</TabsTrigger>}
          {ordered && isIdea && <TabsTrigger value="brief">Brief</TabsTrigger>}
          {ordered && hasTranscripts && <TabsTrigger value="transcripts">Transcripts</TabsTrigger>}
          {ordered && <TabsTrigger value="manuscript">Manuscript</TabsTrigger>}
          {hasEditing && <TabsTrigger value="editing">Editing</TabsTrigger>}
          {ordered && !isIdea && <TabsTrigger value="brief">Brief</TabsTrigger>}
          {ordered && <TabsTrigger value="files">Files</TabsTrigger>}
          {ordered && designAvailable && (isStaff ? project.stage !== "ordered" : true) && <TabsTrigger value="design">Design</TabsTrigger>}
          {ordered && hasPrint && project.stage !== "ordered" && <TabsTrigger value="print">Print prep</TabsTrigger>}
          {ordered && publishing && <TabsTrigger value="publishing">Publishing</TabsTrigger>}
          {ordered && hasLaunch && <TabsTrigger value="launch">Launch</TabsTrigger>}
          <TabsTrigger value="messages">Messages</TabsTrigger>
        </TabsList>
        {ordered && (
          <>
            <TabsContent value="start" className="mt-6">
              <NextSteps
                project={project}
                files={files}
                manuscriptWords={manuscript?.word_count ?? 0}
                briefSent={!!brief?.submitted_at}
                isStaff={isStaff}
                onGo={go}
                onChange={onChange}
              />
              {designWaiting && <section className="mt-6 rounded-xl border border-border p-4">
                <h3 className="font-semibold">{isStaff ? "Author design choices confirmed" : "Waiting for the team to prepare the final designs"}</h3>
                <Button className="mt-2" variant="outline" onClick={() => go("design")}>View confirmed choices</Button>
              </section>}
              {hasEditing && editingDeliveries && <EditingSummary services={editingServices} deliveries={editingDeliveries} onOpen={() => go("editing")} />}
              {hasEditing && editingFailed && <p className="mt-4 text-sm text-destructive">Editing progress could not load.</p>}
            </TabsContent>
            {hasEditing && <TabsContent value="editing" className="mt-6">
              {editingFailed ? <p role="alert" className="text-sm text-destructive">Editing deliveries could not load.</p> :
                editingDeliveries ? <EditingWorkspace bookId={project.id} services={editingServices} deliveries={editingDeliveries}
                  isStaff={isStaff} canEdit={canEditDeliveries} onChange={refreshEditing} /> : loading}
            </TabsContent>}
            <TabsContent value="brief" className="mt-6">
              <Suspense fallback={loading}>
                <BookBrief projectId={project.id} isIdea={isIdea} onSent={() => setTab("start")} />
              </Suspense>
            </TabsContent>
            {hasTranscripts && (
              <TabsContent value="transcripts" className="mt-6">
                <Suspense fallback={loading}>
                  <TranscriptWorkspace project={project} files={files} isStaff={isStaff} readOnly={locked} onOpenManuscript={() => go("manuscript")} />
                </Suspense>
              </TabsContent>
            )}
            {manuscriptOpened && <TabsContent forceMount value="manuscript" className="mt-6 data-[state=inactive]:hidden">
              <Suspense fallback={loading}>
                <ManuscriptEditor key={project.id} projectId={project.id} title={project.title} author={project.author_name ?? ""} readOnly={manuscriptLocked} sourceFile={sourceFile} onClearSource={() => setSourceFile(undefined)} />
                {!manuscriptLocked && <Button variant="outline" className="mt-4" onClick={() => go("files", "manuscript")}>Upload a manuscript as a file</Button>}
              </Suspense>
            </TabsContent>}
            <TabsContent value="files" className="mt-6">
              <ProjectFiles projectId={project.id} files={files} userId={userId} isStaff={isStaff} readOnly={locked} initialKind={uploadKind} onOpenManuscript={manuscriptLocked ? undefined : (file) => { setSourceFile(file); go("manuscript"); }} onChange={onChange} />
            </TabsContent>
            <TabsContent value="design" className="mt-6">
              {designAvailable && <>
                <h3 className="mb-5 text-xl font-medium">Book design</h3>
                <ProjectFiles section="design" showPrint={hasPrint} projectId={project.id} files={files} userId={userId} isStaff={isStaff}
                  readOnly={locked} choices={designChoices} choicesFailed={designChoicesFailed} choicesClosed={choicesClosed}
                  onChoicesChange={refreshDesignChoices} onChange={onChange} />
              </>}
            </TabsContent>
            <TabsContent value="print" className="mt-6">
              <PrintPrep project={project} paidPageCount={paidPrintRun?.print_page_count ?? null} readOnly={locked} />
            </TabsContent>
            <TabsContent value="launch" className="mt-6">
              <Suspense fallback={loading}><LaunchHub project={project} userId={userId} isStaff={isStaff} onChange={onChange} /></Suspense>
            </TabsContent>
            <TabsContent value="publishing" className="mt-6">
              <Suspense fallback={loading}><PublishingHub project={project} files={files} isStaff={isStaff} onChange={onChange} /></Suspense>
            </TabsContent>
          </>
        )}
        <TabsContent value="messages" className="mt-6">
          <MessageThread projectId={project.id} userId={userId} ownerId={project.owner_id} authorLabel={project.author_name || "Author"} />
        </TabsContent>
      </Tabs>
    </section>
  );
}

function Detail({ k, v }: { k: string; v?: string | null | undefined }) {
  return (
    <>
      <dt className="text-muted-foreground">{k}</dt>
      <dd className="first-letter:uppercase">{v || "—"}</dd>
    </>
  );
}
