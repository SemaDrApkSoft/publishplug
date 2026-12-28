import { randomUUID } from "node:crypto";
import { chromium, expect } from "playwright/test";

const origin = new URL(required("PUBLISHPLUG_QA_ORIGIN")).origin;
const run = randomUUID().slice(0, 8);
const author = {
  email: required("PUBLISHPLUG_QA_AUTHOR_EMAIL"),
  password: required("PUBLISHPLUG_QA_AUTHOR_PASSWORD"),
};
const admin = {
  email: required("PUBLISHPLUG_QA_ADMIN_EMAIL"),
  password: required("PUBLISHPLUG_QA_ADMIN_PASSWORD"),
};
const selected = process.argv.slice(2);

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} for the sandbox smoke test.`);
  return value;
}

const bookUrl = (id) => origin + "/books/" + id;

// Optional for workspaces where Chromium does not use the system proxy CA.
// Only the explicitly configured app and Supabase origins use the relay.
async function relayRequests(context) {
  const storageOrigin = new URL(required("VITE_SUPABASE_URL")).origin;
  const trusted = new Set([origin, storageOrigin]);
  await context.route("https://**/*", async (route) => {
    const request = route.request();
    const target = new URL(request.url());
    if (
      !trusted.has(target.origin) ||
      (request.method() === "POST" &&
        /^\/storage\/v1\/object\/(interview-consent|project-files|manual-payment-receipts)\//.test(
          target.pathname,
        ))
    )
      return route.continue();
    try {
      const body = request.postDataBuffer();
      const res = await fetch(request.url(), {
        method: request.method(),
        headers: await request.allHeaders(),
        ...(body ? { body } : {}),
        redirect: "manual",
        signal: AbortSignal.timeout(18000),
      });
      const hdrs = Object.fromEntries(
        [...res.headers].filter(([key]) => !["content-length", "content-encoding"].includes(key)),
      );
      await route.fulfill({
        status: res.status,
        headers: hdrs,
        body: Buffer.from(await res.arrayBuffer()),
      });
    } catch {
      await route.abort();
    }
  });
  await context.exposeBinding("uploadFixtureThroughSystemTrust", async (_source, value) => {
    const url = new URL(value.url);
    if (
      url.origin !== storageOrigin ||
      !/^\/storage\/v1\/object\/(interview-consent|project-files|manual-payment-receipts)\//.test(
        url.pathname,
      )
    ) {
      throw Error("Unexpected upload destination");
    }
    const headers = new Headers(value.headers);
    headers.delete("content-length");
    headers.delete("content-type");
    const data = new FormData();
    for (const part of value.parts) {
      if (part.type === "text") data.append(part.name, part.value);
      else
        data.append(
          part.name,
          new Blob([Uint8Array.from(part.bytes)], { type: part.mime }),
          part.filename,
        );
    }
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: data,
      signal: AbortSignal.timeout(18000),
    });
    return { status: response.status, body: await response.text() };
  });
  await context.addInitScript((storageOrigin) => {
    const fetchDirect = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = new URL(
        typeof input === "string" ? input : (input.url ?? input.href),
        location.origin,
      );
      if (
        url.origin === storageOrigin &&
        /^\/storage\/v1\/object\/(interview-consent|project-files|manual-payment-receipts)\//.test(
          url.pathname,
        ) &&
        init?.body instanceof FormData
      ) {
        const parts = await Promise.all(
          [...init.body].map(async ([name, value]) =>
            typeof value === "string"
              ? { name, type: "text", value }
              : {
                  name,
                  type: "file",
                  filename: value.name,
                  mime: value.type,
                  bytes: [...new Uint8Array(await value.arrayBuffer())],
                },
          ),
        );
        const remote = await window.uploadFixtureThroughSystemTrust({
          url: url.href,
          headers: [...new Headers(init.headers)],
          parts,
        });
        return new Response(remote.body, {
          status: remote.status,
          headers: { "content-type": "application/json" },
        });
      }
      return fetchDirect(input, init);
    };
  }, storageOrigin);
}

async function logIn(browser, user) {
  const context = await browser.newContext();
  if (process.env.PUBLISHPLUG_QA_RELAY === "1") await relayRequests(context);
  const page = await context.newPage();
  page.setDefaultTimeout(24000);
  await page.goto(origin + "/auth", { waitUntil: "networkidle", timeout: 65000 });
  await page.getByLabel("Email", { exact: true }).fill(user.email);
  await page.getByLabel("Password", { exact: true }).fill(user.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL("**/dashboard", { timeout: 35000 });
  return page;
}
const png = {
  name: "journey-qa.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jH3sAAAAASUVORK5CYII=",
    "base64",
  ),
};
const wav = Buffer.alloc(44 + 1600);
wav.write("RIFF");
wav.writeUInt32LE(wav.length - 8, 4);
wav.write("WAVEfmt ", 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24);
wav.writeUInt32LE(16000, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write("data", 36);
wav.writeUInt32LE(1600, 40);
const recording = { name: "sample.wav", mimeType: "audio/wav", buffer: wav };
const manuscript = {
  name: "sample.txt",
  mimeType: "text/plain",
  buffer: Buffer.from("A fictional manuscript for the Publish Plug journey test."),
};
const routes = {
  idea: "Idea or outline",
  manuscript: "Raw manuscript",
  audio: "Audio recording",
  interview: "Interview",
  monograph: "Monograph",
};
const button = (page, name) => page.getByRole("button", { name, exact: true });

async function wizard(page, key, source, title) {
  console.log("Intake:", source);
  await page.goto(origin + "/books/new", { waitUntil: "networkidle" });
  await page.locator("#title").fill(title);
  await page.locator("#words").fill("12000");
  await button(page, "Next").click();
  await page.getByRole("radio", { name: new RegExp("^" + source) }).click();
  if (key === "audio" || key === "interview") await page.locator("#hours").fill("1");
  if (key === "monograph") await page.getByRole("checkbox", { name: /I confirm I hold/ }).check();
  await button(page, "Next").click();
  await page.getByRole("button", { name: /E-Book/ }).click();
  await button(page, "Next").click();
  await button(page, "Get my quote").click();
  await page.waitForURL(/\/books\/[a-f\d-]{36}$/, { timeout: 35000 });
  return new URL(page.url()).pathname.split("/").at(-1);
}

async function addConsent(page) {
  const name = "Fictional Interviewee";
  await page.getByLabel("Interviewee name", { exact: true }).fill(name);
  await button(page, "Add interviewee").click();
  await button(page, "Upload form for " + name).click();
  const modal = page.getByRole("dialog", { name: "Signed form for " + name });
  await modal.getByLabel("Consent form file").setInputFiles(png);
  await modal.getByRole("checkbox", { name: "This form is signed by " + name + "." }).check();
  await button(modal, "Save signed form").click();
  await expect(modal).toBeHidden();
}

async function checkout(author, team, key, id) {
  const accept = button(author, "Accept quote & place order");
  if (key === "idea") {
    await expect(accept).toBeDisabled();
    await team.goto(bookUrl(id), { waitUntil: "networkidle" });
    await team.getByLabel(/^Price for .*Ghostwriting/i).fill("50000");
    await button(team, "Set").click();
    await expect(team.getByText("Custom quotes", { exact: true })).toHaveCount(0);
    await author.reload({ waitUntil: "networkidle" });
  }
  if (key === "interview") {
    await expect(accept).toBeDisabled();
    await addConsent(author);
  }
  await expect(accept).toBeEnabled();
  await accept.click();
  await button(author, "Upload bank transfer receipt").click();
  await author.getByLabel("Transfer reference", { exact: true }).fill("QA-" + id.slice(0, 8));
  await author.getByLabel("Receipt file", { exact: true }).setInputFiles(png);
  await button(author, "Submit for admin review").click();
  await expect(author.getByText(/receipt awaiting review/i)).toBeVisible();
  await team.goto(origin + "/staff", { waitUntil: "networkidle" });
  const receipt = team
    .locator("article")
    .filter({ has: button(team, "Confirm payment") })
    .filter({ hasText: "QA-" + id.slice(0, 8) });
  await button(receipt, "Confirm payment").click();
  await expect(team.getByText("Manual payment confirmed.", { exact: true })).toBeVisible();
  await author.reload({ waitUntil: "networkidle" });
  console.log("Sandbox checkout confirmed:", routes[key]);
}

async function handoff(page, team, key, id) {
  const start = button(page, "Start my book");
  await expect(start).toBeDisabled();
  if (key === "idea") {
    await button(page, "Open brief").click();
    for (const key of ["pitch", "audience", "message"])
      await page.locator("#brief-" + key).fill("Fictional brief " + key);
    await button(page, "Send brief to the team").click();
  } else if (key === "manuscript") {
    await button(page, "Open manuscript").click();
    const editor = page.locator(".tiptap[contenteditable=true]");
    await editor.fill("This is my fictional manuscript for the journey test.");
    await expect(page.getByRole("status").filter({ hasText: /Saved / })).toBeVisible({
      timeout: 15000,
    });
    await page.getByRole("tab", { name: "Next steps" }).click();
  } else {
    const mono = key === "monograph";
    await button(page, mono ? "Upload monograph" : "Upload recordings").click();
    await page.getByLabel("Choose files to upload").setInputFiles(mono ? manuscript : recording);
    await expect(
      page.getByText(mono ? manuscript.name : recording.name, { exact: true }),
    ).toBeVisible();
    await page.getByRole("tab", { name: "Next steps" }).click();
  }
  await expect(start).toBeEnabled();
  await start.click();
  await expect(
    page.getByRole("heading", { name: "Writing and editing are under way" }),
  ).toBeVisible();
  await team.goto(bookUrl(id), { waitUntil: "networkidle" });
  await expect(button(team, "Move to Design")).toBeVisible();
  console.log("Content handoff visible to author and team:", routes[key]);
}

for (const key of selected) {
  if (!Object.hasOwn(routes, key)) throw new Error(`Unknown starting point: ${key}`);
}

const browser = await chromium.launch({
  executablePath: process.env.PUBLISHPLUG_QA_CHROMIUM || undefined,
});
const failures = [];
try {
  const authorPage = await logIn(browser, author);
  const adminPage = await logIn(browser, admin);
  adminPage.on("dialog", (dialog) => dialog.accept());
  for (const [key, source] of Object.entries(routes)) {
    if (selected.length && !selected.includes(key)) continue;
    const title = `F27 QA ${source} ${run}`;
    console.log("Starting", title);
    try {
      const id = await wizard(authorPage, key, source, title);
      console.log("Fixture book:", id);
      await checkout(authorPage, adminPage, key, id);
      await handoff(authorPage, adminPage, key, id);
    } catch (error) {
      failures.push(key);
      console.error(key, error.message);
    }
  }
} finally {
  await browser.close();
}
if (failures.length) {
  console.error("Failed starting points:", failures.join(", "));
  process.exitCode = 1;
}
