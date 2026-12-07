// Any form that can send its answers to a web address (website enquiry form, Zapier, Make, Pabbly, JustDial...).
// POST JSON or a normal form: name, phone, email, city, plus any other fields, which are kept as notes.
import { db } from "@/lib/db";
import { pickContact, readableLabel, receiveLead, recordIntegrationError } from "@/server/lead-integrations";

export const dynamic = "force-dynamic";

const MAX_FIELDS = 60;

function flatten(value: unknown, prefix = ""): [string, string][] {
  if (value === null || value === undefined) return [];
  if (typeof value !== "object") return [[prefix || "value", String(value)]];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, inner]) =>
    flatten(inner, prefix ? `${prefix} ${key}` : key),
  );
}

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const integration = await db.leadIntegration.findUnique({ where: { hookToken: (await params).token } });
  if (!integration?.key.startsWith("source:") || !integration.isActive) return new Response("Not found", { status: 404 });

  let fields: [string, string][];
  try {
    const type = request.headers.get("content-type") ?? "";
    if (type.includes("application/json")) fields = flatten(await request.json());
    else fields = [...(await request.formData()).entries()].map(([key, value]) => [key, String(value)]);
  } catch {
    return Response.json({ ok: false, error: "Send JSON or form fields" }, { status: 400 });
  }
  fields = fields.slice(0, MAX_FIELDS).map(([key, value]) => [key.slice(0, 80), value.slice(0, 1000)]);

  const contact = pickContact(fields);
  if (!contact.phone && !contact.email) {
    return Response.json({ ok: false, error: "Send at least a phone or an email" }, { status: 400 });
  }
  const id = fields.find(([key]) => ["id", "lead_id", "leadid"].includes(key.toLowerCase()))?.[1];
  try {
    const sourceId = integration.key.slice("source:".length);
    const source = await db.leadSource.findUnique({ where: { id: sourceId }, select: { id: true, name: true } });
    const result = await receiveLead(integration, source?.id ?? null, {
      externalId: id ?? `${contact.phone ?? ""}|${contact.email ?? ""}|${new Date().toISOString().slice(0, 16)}`,
      ...contact,
      answers: fields.map(([key, value]) => [readableLabel(key), value]),
      via: source?.name ?? "web form",
    });
    return Response.json({ ok: true, status: result.status });
  } catch (error) {
    await recordIntegrationError(integration.id, error instanceof Error ? error.message : String(error));
    return Response.json({ ok: false, error: "Couldn't save the lead" }, { status: 500 });
  }
}
