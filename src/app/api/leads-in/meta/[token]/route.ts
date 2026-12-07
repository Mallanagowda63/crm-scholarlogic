// Facebook & Instagram lead forms (Meta Lead Ads). Meta calls this address:
//   GET  once, to verify it (hub.verify_token must match the token shown in Settings)
//   POST for every new lead: only the lead's id is sent, so the answers are read from the Graph API.
import { db } from "@/lib/db";
import {
  decryptSecrets,
  META_GRAPH,
  metaSourceId,
  pickContact,
  readableLabel,
  receiveLead,
  recordIntegrationError,
  sameSecret,
  validMetaSignature,
} from "@/server/lead-integrations";

export const dynamic = "force-dynamic";

async function findMeta(token: string) {
  const integration = await db.leadIntegration.findUnique({ where: { hookToken: token } });
  return integration?.key === "meta" && integration.isActive ? integration : null;
}

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const integration = await findMeta((await params).token);
  const url = new URL(request.url);
  const secrets = integration ? decryptSecrets(integration.secrets) : {};
  if (
    integration &&
    url.searchParams.get("hub.mode") === "subscribe" &&
    sameSecret(url.searchParams.get("hub.verify_token"), secrets.verifyToken)
  ) {
    await db.leadIntegration.update({ where: { id: integration.id }, data: { lastTestAt: new Date(), lastError: null } });
    return new Response(url.searchParams.get("hub.challenge") ?? "", { headers: { "Content-Type": "text/plain" } });
  }
  return new Response("Verify token doesn't match", { status: 403 });
}

type MetaLead = {
  id: string;
  created_time?: string;
  field_data?: { name: string; values?: string[] }[];
  platform?: string;
  form_id?: string;
  ad_name?: string;
  campaign_name?: string;
  error?: { message?: string };
};

async function fetchLead(leadId: string, pageToken: string): Promise<MetaLead> {
  const read = async (fields: string) => {
    const url = `${META_GRAPH}/${encodeURIComponent(leadId)}?fields=${fields}&access_token=${encodeURIComponent(pageToken)}`;
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
    return (await response.json()) as MetaLead;
  };
  const full = await read("created_time,field_data,platform,form_id,ad_name,campaign_name");
  // Some tokens can't read the ad details; the answers alone are enough.
  return full.error ? read("created_time,field_data") : full;
}

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const integration = await findMeta((await params).token);
  if (!integration) return new Response("Not found", { status: 404 });

  const raw = await request.text();
  const secrets = decryptSecrets(integration.secrets);
  if (!validMetaSignature(raw, request.headers.get("x-hub-signature-256"), secrets.appSecret)) {
    await recordIntegrationError(integration.id, "A webhook arrived with a wrong signature. Check the App secret.");
    return new Response("Bad signature", { status: 401 });
  }

  let body: { object?: string; entry?: { changes?: { field?: string; value?: { leadgen_id?: string; form_id?: string } }[] }[] };
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response("Bad JSON", { status: 400 });
  }

  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const leadId = change.field === "leadgen" ? change.value?.leadgen_id : undefined;
      if (!leadId) continue;
      try {
        if (!secrets.pageToken) throw new Error("No Page access token saved.");
        const lead = await fetchLead(String(leadId), secrets.pageToken);
        if (lead.error || !lead.field_data) throw new Error(`Meta refused to share lead ${leadId}: ${lead.error?.message ?? "no answers"}`);
        const answers = lead.field_data.map(({ name, values }) => [readableLabel(name), (values ?? []).join(", ")] as [string, string]);
        const isInstagram = lead.platform?.toLowerCase().startsWith("ig");
        const extra: [string, string][] = [
          ...(lead.campaign_name ? [["Campaign", lead.campaign_name] as [string, string]] : []),
          ...(lead.ad_name ? [["Ad", lead.ad_name] as [string, string]] : []),
        ];
        await receiveLead(integration, await metaSourceId(lead.platform), {
          externalId: String(leadId),
          ...pickContact(lead.field_data.map(({ name, values }) => [name, (values ?? [])[0] ?? ""])),
          answers: [...answers, ...extra],
          via: `${isInstagram ? "Instagram" : "Facebook"} lead form`,
        });
      } catch (error) {
        await recordIntegrationError(integration.id, error instanceof Error ? error.message : String(error));
      }
    }
  }
  // Meta resends anything that isn't answered with 200, so problems are recorded instead.
  return Response.json({ ok: true });
}
