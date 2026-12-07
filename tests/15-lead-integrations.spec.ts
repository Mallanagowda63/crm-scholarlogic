import { expect, test, type Page } from "@playwright/test";

import { db, signIn } from "./helpers";

let lastStamp = 0;
const newPhone = () => {
  lastStamp = Math.max(lastStamp + 1, Date.now());
  return `8${String(lastStamp % 1_000_000_000).padStart(9, "0")}`;
};

async function openConnect(page: Page, sourceName: string) {
  await signIn(page, "admin");
  await page.goto("/settings?section=sources", { waitUntil: "networkidle" });
  await page.locator(`[data-list-item="${sourceName}"]`).getByRole("button", { name: new RegExp(`Connect`) }).click();
  const dialog = page.getByRole("dialog", { name: `Connect ${sourceName}` });
  await expect(dialog).toBeVisible();
  if (await dialog.getByRole("button", { name: "Start" }).isVisible()) {
    await dialog.getByRole("button", { name: "Start" }).click();
  }
  return dialog;
}

/** The address as the test server sees it (the shown URL uses the public address). */
const local = (shown: string) => new URL(shown).pathname.replace(/^\/crm/, "");

test.describe("Lead source connections", () => {
  test("a web form posting to a source's address adds a lead once, under that source", async ({ page }) => {
    const source = await db.leadSource.upsert({ where: { name: "Website form" }, update: { isActive: true }, create: { name: "Website form" } });
    await db.leadIntegration.deleteMany({ where: { key: `source:${source.id}` } });
    const dialog = await openConnect(page, "Website form");
    const url = local(await dialog.getByLabel("Web address (POST)").inputValue());

    const phone = newPhone();
    const sent = { id: `web-${phone}`, name: "Webhook Heron", phone, email: `heron${phone}@example.com`, course: "Data Science" };
    const first = await page.request.post(url, { data: sent });
    expect(first.status()).toBe(200);
    expect(await first.json()).toMatchObject({ ok: true, status: "created" });
    // The same lead sent again isn't added twice.
    expect(await (await page.request.post(url, { data: sent })).json()).toMatchObject({ status: "repeat" });

    const leads = await db.student.findMany({ where: { phone: `+91${phone}` }, include: { activities: true } });
    expect(leads).toHaveLength(1);
    expect(leads[0].sourceId).toBe(source.id);
    expect(leads[0].activities.map((a) => a.body).join("\n")).toContain("Course: Data Science");

    // Someone already in the CRM gets a note, not a second record.
    const again = await page.request.post(url, { form: { name: "Webhook Heron", phone, message: "Call me after 6" } });
    expect(await again.json()).toMatchObject({ status: "existing" });
    expect(await db.student.count({ where: { phone: `+91${phone}` } })).toBe(1);

    expect((await page.request.post(url, { data: { name: "No Contact" } })).status()).toBe(400);
    expect((await page.request.post("/api/leads-in/webhook/not-a-token", { data: sent })).status()).toBe(404);
  });

  test("Google Ads leads need the key, and test leads only mark the connection as working", async ({ page }) => {
    await db.leadIntegration.deleteMany({ where: { key: "google_ads" } });
    const dialog = await openConnect(page, "Google Ads");
    const url = local(await dialog.getByLabel("Webhook URL").inputValue());
    const key = await dialog.getByLabel("Key", { exact: true }).inputValue();
    const phone = newPhone();
    const lead = (extra: object) => ({
      lead_id: `g-${phone}`,
      user_column_data: [
        { column_id: "FULL_NAME", column_name: "Full Name", string_value: "Google Kestrel" },
        { column_id: "PHONE_NUMBER", column_name: "User Phone", string_value: `+91${phone}` },
      ],
      ...extra,
    });

    expect((await page.request.post(url, { data: lead({ google_key: "wrong" }) })).status()).toBe(401);
    expect((await page.request.post(url, { data: lead({ google_key: key, is_test: true }) })).status()).toBe(200);
    expect(await db.student.count({ where: { phone: `+91${phone}` } })).toBe(0);
    expect((await db.leadIntegration.findUniqueOrThrow({ where: { key: "google_ads" } })).lastTestAt).not.toBeNull();

    expect((await page.request.post(url, { data: lead({ google_key: key }) })).status()).toBe(200);
    const saved = await db.student.findFirstOrThrow({ where: { phone: `+91${phone}` }, include: { source: true } });
    expect(saved.name).toBe("Google Kestrel");
    expect(saved.source?.key).toBe("google_ads");
  });

  test("Meta checks the verify token and refuses unsigned leads", async ({ page }) => {
    await db.leadIntegration.deleteMany({ where: { key: "meta" } });
    const dialog = await openConnect(page, "Instagram");
    const url = local(await dialog.getByLabel("Callback URL").inputValue());
    const verify = await dialog.getByLabel("Verify token").inputValue();

    const ok = await page.request.get(`${url}?hub.mode=subscribe&hub.verify_token=${verify}&hub.challenge=12345`);
    expect(ok.status()).toBe(200);
    expect(await ok.text()).toBe("12345");
    expect((await page.request.get(`${url}?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1`)).status()).toBe(403);
    expect((await page.request.post(url, { data: { object: "page", entry: [] } })).status()).toBe(401);
  });
});
