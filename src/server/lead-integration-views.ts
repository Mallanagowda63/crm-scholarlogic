import { headers } from "next/headers";

import { BASE_PATH } from "@/lib/base-path";
import { db } from "@/lib/db";
import { decryptSecrets, settingsOf, type IntegrationKind } from "@/server/lead-integrations";

/** What the Connect dialog shows. Admin-only, so it includes the values they paste into Meta or Google. */
export type IntegrationView = {
  key: string;
  kind: IntegrationKind;
  connected: boolean;
  isActive: boolean;
  hookUrl: string | null;
  verifyToken: string | null;
  googleKey: string | null;
  hasAppSecret: boolean;
  hasPageToken: boolean;
  pageId: string | null;
  pageName: string | null;
  subscribed: boolean;
  leadCount: number;
  lastLeadAt: string | null;
  lastTestAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
};

/** The address people outside reach the CRM at, such as https://scholarlogiclms.in/crm. */
async function publicBase() {
  const authUrl = process.env.AUTH_URL?.replace(/\/api\/auth\/?$/, "");
  if (authUrl) return authUrl.replace(/\/+$/, "");
  const list = await headers();
  const host = list.get("x-forwarded-host") ?? list.get("host") ?? "localhost";
  const proto = list.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}${BASE_PATH}`;
}

const PATHS: Record<IntegrationKind, string> = { meta: "meta", google_ads: "google", webhook: "webhook" };

/** Every connection, for the Lead sources settings page, by integration key. */
export async function integrationViews(): Promise<Record<string, IntegrationView>> {
  const rows = await db.leadIntegration.findMany();
  const base = await publicBase();
  return Object.fromEntries(
    rows.map((row) => {
      const kind: IntegrationKind = row.key === "meta" ? "meta" : row.key === "google_ads" ? "google_ads" : "webhook";
      const secrets = decryptSecrets(row.secrets);
      const settings = settingsOf(row.settings);
      const view: IntegrationView = {
        key: row.key,
        kind,
        connected: kind === "meta" ? Boolean(secrets.appSecret && secrets.pageToken) : true,
        isActive: row.isActive,
        hookUrl: `${base}/api/leads-in/${PATHS[kind]}/${row.hookToken}`,
        verifyToken: secrets.verifyToken ?? null,
        googleKey: kind === "google_ads" ? (secrets.key ?? null) : null,
        hasAppSecret: Boolean(secrets.appSecret),
        hasPageToken: Boolean(secrets.pageToken),
        pageId: settings.pageId ?? null,
        pageName: settings.pageName ?? null,
        subscribed: Boolean(settings.subscribed),
        leadCount: row.leadCount,
        lastLeadAt: row.lastLeadAt?.toISOString() ?? null,
        lastTestAt: row.lastTestAt?.toISOString() ?? null,
        lastError: row.lastError,
        lastErrorAt: row.lastErrorAt?.toISOString() ?? null,
      };
      return [row.key, view];
    }),
  );
}

