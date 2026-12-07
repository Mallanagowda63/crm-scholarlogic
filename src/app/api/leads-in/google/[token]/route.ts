// Google Ads lead forms: Google posts each lead here as JSON, with the key typed in the lead form's webhook settings.
import { db } from "@/lib/db";
import { decryptSecrets, pickContact, readableLabel, receiveLead, recordIntegrationError, sameSecret } from "@/server/lead-integrations";

export const dynamic = "force-dynamic";

type GoogleLead = {
  lead_id?: string;
  google_key?: string;
  is_test?: boolean;
  campaign_id?: number | string;
  form_id?: number | string;
  user_column_data?: { column_id?: string; column_name?: string; string_value?: string }[];
};

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const integration = await db.leadIntegration.findUnique({ where: { hookToken: (await params).token } });
  if (integration?.key !== "google_ads" || !integration.isActive) return new Response("Not found", { status: 404 });

  let body: GoogleLead;
  try {
    body = await request.json();
  } catch {
    return new Response("Bad JSON", { status: 400 });
  }
  if (!sameSecret(body.google_key, decryptSecrets(integration.secrets).key)) {
    await recordIntegrationError(integration.id, "A lead arrived with the wrong key. Copy the key from here into the Google Ads lead form again.");
    return new Response("Wrong key", { status: 401 });
  }

  if (body.is_test) {
    await db.leadIntegration.update({ where: { id: integration.id }, data: { lastTestAt: new Date(), lastError: null } });
    return Response.json({});
  }

  const columns = body.user_column_data ?? [];
  const byId = columns.map((column) => [String(column.column_id ?? column.column_name ?? ""), column.string_value ?? ""] as [string, string]);
  const contact = pickContact(byId);
  try {
    const source = await db.leadSource.findUnique({ where: { key: "google_ads" }, select: { id: true } });
    await receiveLead(integration, source?.id ?? null, {
      externalId: String(body.lead_id ?? `${Date.now()}`),
      ...contact,
      answers: columns.map((column) => [column.column_name || readableLabel(String(column.column_id ?? "")), column.string_value ?? ""]),
      via: "Google Ads lead form",
    });
  } catch (error) {
    await recordIntegrationError(integration.id, error instanceof Error ? error.message : String(error));
    return new Response("Couldn't save the lead", { status: 500 });
  }
  return Response.json({});
}
