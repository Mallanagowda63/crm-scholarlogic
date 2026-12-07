"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { db } from "@/lib/db";
import { getUserWithAccess } from "@/lib/session";
import { recordAudit } from "@/server/audit";
import {
  decryptSecrets,
  encryptSecrets,
  integrationKey,
  kindForSource,
  META_GRAPH,
  newToken,
  settingsOf,
  type IntegrationSecrets,
  type IntegrationSettings,
} from "@/server/lead-integrations";

export type IntegrationResult = { ok: true; message?: string } | { ok: false; error: string };

const NO_ACCESS = "You don't have permission to do that.";
const GENERIC_ERROR = "Something went wrong. Please try again.";
const getAdmin = () => getUserWithAccess("settings");

async function sourceKind(sourceId: unknown) {
  const id = z.string().min(1).max(64).safeParse(sourceId);
  if (!id.success) return null;
  const source = await db.leadSource.findUnique({ where: { id: id.data }, select: { id: true, key: true, name: true } });
  const kind = source ? kindForSource(source.key) : null;
  return source && kind ? { source, kind, key: integrationKey(kind, source.id) } : null;
}

/** Creates the connection's web address and tokens, so they can be copied into Meta or Google. */
export async function startIntegration(sourceId: unknown): Promise<IntegrationResult> {
  const user = await getAdmin();
  if (!user) return { ok: false, error: NO_ACCESS };
  const found = await sourceKind(sourceId);
  if (!found) return { ok: false, error: "This source can't be connected." };
  try {
    const secrets: IntegrationSecrets =
      found.kind === "meta" ? { verifyToken: newToken(18) } : found.kind === "google_ads" ? { key: newToken(18) } : {};
    await db.leadIntegration.upsert({
      where: { key: found.key },
      update: { isActive: true },
      create: { key: found.key, hookToken: newToken(), secrets: encryptSecrets(secrets) },
    });
    await recordAudit(db, { actorId: user.id, action: "integration.started", entityType: "LeadIntegration", entityId: found.key });
    revalidatePath("/settings");
    return { ok: true };
  } catch (error) {
    console.error("startIntegration failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
}

const metaSchema = z.object({
  appSecret: z.string().trim().max(200),
  pageToken: z.string().trim().max(1000),
  pageId: z.string().trim().max(40).regex(/^\d*$/, "The Page ID is a number"),
});

type GraphReply = { id?: string; name?: string; success?: boolean; error?: { message?: string } };

async function graph(path: string, token: string, method: "GET" | "POST" = "GET"): Promise<GraphReply> {
  const separator = path.includes("?") ? "&" : "?";
  const response = await fetch(`${META_GRAPH}/${path}${separator}access_token=${encodeURIComponent(token)}`, {
    method,
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  return (await response.json().catch(() => ({ error: { message: `Meta answered ${response.status}` } }))) as GraphReply;
}

/**
 * Saves the Meta details. Blank fields keep what's saved. With a Page token it also checks the token
 * and subscribes the Page to lead notifications, which is the step people most often miss.
 */
export async function saveMetaIntegration(input: unknown): Promise<IntegrationResult> {
  const user = await getAdmin();
  if (!user) return { ok: false, error: NO_ACCESS };
  const parsed = metaSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? GENERIC_ERROR };

  try {
    const row = await db.leadIntegration.findUnique({ where: { key: "meta" } });
    if (!row) return { ok: false, error: "Press Connect first." };
    const secrets = decryptSecrets(row.secrets);
    const settings: IntegrationSettings = { ...settingsOf(row.settings) };
    if (parsed.data.appSecret) secrets.appSecret = parsed.data.appSecret;
    if (parsed.data.pageToken) secrets.pageToken = parsed.data.pageToken;
    if (parsed.data.pageId) settings.pageId = parsed.data.pageId;

    let message = "Saved.";
    if (secrets.pageToken) {
      const me = await graph("me?fields=id,name", secrets.pageToken);
      if (me.error || !me.id) {
        return { ok: false, error: `Meta didn't accept the Page access token: ${me.error?.message ?? "unknown reply"}` };
      }
      if (settings.pageId && settings.pageId !== me.id) {
        return { ok: false, error: `That token belongs to ${me.name ?? "another Page"} (ID ${me.id}), not Page ID ${settings.pageId}. Make the token for the right Page.` };
      }
      settings.pageId = me.id;
      settings.pageName = me.name;
      const subscribe = await graph(`${me.id}/subscribed_apps?subscribed_fields=leadgen`, secrets.pageToken, "POST");
      settings.subscribed = Boolean(subscribe.success);
      message = subscribe.success
        ? `Connected to the Page "${me.name}". New Facebook and Instagram leads will arrive here.`
        : `Token works for "${me.name}", but the Page couldn't be subscribed to leads: ${subscribe.error?.message ?? "unknown reply"}. Check that the token has pages_manage_metadata and leads_retrieval.`;
    }

    await db.leadIntegration.update({
      where: { id: row.id },
      data: { secrets: encryptSecrets(secrets), settings, isActive: true, lastError: null },
    });
    await recordAudit(db, {
      actorId: user.id,
      action: "integration.saved",
      entityType: "LeadIntegration",
      entityId: "meta",
      after: { pageId: settings.pageId ?? null, pageName: settings.pageName ?? null, subscribed: settings.subscribed ?? false },
    });
    revalidatePath("/settings");
    return { ok: true, message };
  } catch (error) {
    console.error("saveMetaIntegration failed", error);
    return { ok: false, error: "Couldn't reach Meta. Check the internet connection and try again." };
  }
}

/** Removes a connection. Leads already received stay. */
export async function disconnectIntegration(sourceId: unknown): Promise<IntegrationResult> {
  const user = await getAdmin();
  if (!user) return { ok: false, error: NO_ACCESS };
  const found = await sourceKind(sourceId);
  if (!found) return { ok: false, error: "This source can't be connected." };
  try {
    await db.leadIntegration.deleteMany({ where: { key: found.key } });
    await recordAudit(db, { actorId: user.id, action: "integration.removed", entityType: "LeadIntegration", entityId: found.key });
    revalidatePath("/settings");
    return { ok: true };
  } catch (error) {
    console.error("disconnectIntegration failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
}
