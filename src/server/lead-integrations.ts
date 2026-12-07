import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import type { LeadIntegration, Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";

import { db } from "@/lib/db";
import { normalizePhone } from "@/lib/phone";
import { firstStageId, pickNextCounsellor } from "@/server/leads";
import { LOCKED_TRANSACTION } from "@/server/stages";

// ---------- which kind of connection a lead source gets

export type IntegrationKind = "meta" | "google_ads" | "webhook";

/** Sources the CRM fills by itself, which have nothing to connect. */
const NOT_CONNECTABLE = new Set(["lms", "registration_form", "phone_call", "walk_in"]);

export function kindForSource(sourceKey: string | null): IntegrationKind | null {
  if (sourceKey && NOT_CONNECTABLE.has(sourceKey)) return null;
  if (sourceKey === "instagram" || sourceKey === "meta_ads") return "meta";
  if (sourceKey === "google_ads") return "google_ads";
  return "webhook";
}

/** The integration row key: Instagram and Meta Ads share one Meta connection. */
export function integrationKey(kind: IntegrationKind, sourceId: string) {
  return kind === "webhook" ? `source:${sourceId}` : kind;
}

export const META_GRAPH = "https://graph.facebook.com/v21.0";

// ---------- secrets, encrypted with AUTH_SECRET

export type IntegrationSecrets = {
  /** Meta: App secret (checks that a webhook really comes from Meta). */
  appSecret?: string;
  /** Meta: Page access token (reads the lead's answers). */
  pageToken?: string;
  /** Meta: the token Meta sends back when the webhook is verified. */
  verifyToken?: string;
  /** Google Ads: the key Google sends with every lead. Webhook: optional extra key. */
  key?: string;
};

function cipherKey() {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET isn't set");
  return createHash("sha256").update(`${secret}:lead-integrations`).digest();
}

export function encryptSecrets(secrets: IntegrationSecrets) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", cipherKey(), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(secrets), "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((part) => part.toString("base64")).join(".");
}

export function decryptSecrets(value: string): IntegrationSecrets {
  try {
    const [iv, tag, data] = value.split(".").map((part) => Buffer.from(part, "base64"));
    const decipher = createDecipheriv("aes-256-gcm", cipherKey(), iv);
    decipher.setAuthTag(tag);
    return JSON.parse(Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8"));
  } catch {
    return {};
  }
}

export const newToken = (bytes = 24) => randomBytes(bytes).toString("base64url");

/** Compares two strings in constant time. */
export function sameSecret(a: string | null | undefined, b: string | null | undefined) {
  if (!a || !b) return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Meta signs each webhook with the App secret: X-Hub-Signature-256: sha256=<hex>. */
export function validMetaSignature(rawBody: string, header: string | null, appSecret: string | undefined) {
  if (!header || !appSecret) return false;
  const expected = `sha256=${createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex")}`;
  return sameSecret(header, expected);
}

// ---------- saving an incoming lead

export type IncomingLead = {
  /** The id the outside service gives the lead, so a resend isn't saved twice. */
  externalId: string;
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  city?: string | null;
  /** Every answer from the form, shown on the lead's timeline. */
  answers: [string, string][];
  /** Such as "Instagram lead form: Summer batch". */
  via: string;
};

export type ReceiveResult = { status: "created" | "existing" | "repeat"; studentId: string | null };

const clean = (value: string | null | undefined, max: number) => {
  const text = String(value ?? "").trim();
  return text ? text.slice(0, max) : null;
};

/**
 * Adds the lead in the first pipeline stage with the given source, assigned by round robin.
 * Someone already in the CRM (same phone or email) isn't added again: their timeline gets a note.
 */
export async function receiveLead(integration: LeadIntegration, sourceId: string | null, lead: IncomingLead): Promise<ReceiveResult> {
  const externalId = lead.externalId.slice(0, 200);
  const seen = await db.externalLead.findUnique({
    where: { integrationId_externalId: { integrationId: integration.id, externalId } },
  });
  if (seen) return { status: "repeat", studentId: seen.studentId };

  const phone = normalizePhone(String(lead.phone ?? "")) ?? "";
  const email = clean(lead.email, 200)?.toLowerCase() ?? null;
  const name = clean(lead.name, 120) ?? (email ? email.split("@")[0] : null) ?? "New lead";
  const answers = lead.answers
    .filter(([, value]) => value.trim())
    .map(([question, value]) => `${question}: ${value}`.slice(0, 500));
  const note = [`New enquiry from ${lead.via}.`, ...answers].join("\n").slice(0, 5000);

  const result = await db.$transaction(async (tx) => {
    const existing =
      phone || email
        ? await tx.student.findFirst({
            where: {
              deletedAt: null,
              OR: [
                ...(phone ? [{ phone }, { alternatePhone: phone }] : []),
                ...(email ? [{ email: { equals: email, mode: "insensitive" as const } }] : []),
              ],
            },
            orderBy: { createdAt: "asc" },
            select: { id: true, name: true, assignedToId: true },
          })
        : null;

    let studentId: string;
    let status: ReceiveResult["status"];
    let ownerId: string | null;
    if (existing) {
      studentId = existing.id;
      ownerId = existing.assignedToId;
      status = "existing";
      await tx.activity.create({ data: { studentId, type: "NOTE", body: `Enquired again. ${note}`.slice(0, 5000) } });
    } else {
      ownerId = await pickNextCounsellor(tx);
      const created = await tx.student.create({
        data: {
          name,
          phone,
          email,
          city: clean(lead.city, 80),
          sourceId,
          stageId: await firstStageId(),
          assignedToId: ownerId,
        },
      });
      studentId = created.id;
      status = "created";
      await tx.activity.create({ data: { studentId, type: "NOTE", body: note } });
    }

    await tx.externalLead.create({ data: { integrationId: integration.id, externalId, studentId } });
    await tx.leadIntegration.update({
      where: { id: integration.id },
      data: { leadCount: { increment: 1 }, lastLeadAt: new Date() },
    });
    if (ownerId) {
      await tx.notification.create({
        data: {
          userId: ownerId,
          title: status === "created" ? "New lead" : "Lead enquired again",
          message: `${existing?.name ?? name} via ${lead.via}`.slice(0, 300),
          link: `/students/${studentId}`,
        },
      });
    }
    return { status, studentId };
  }, LOCKED_TRANSACTION);

  revalidatePath("/leads");
  return result;
}

export async function recordIntegrationError(integrationId: string, message: string) {
  console.error(`Lead integration ${integrationId}: ${message}`);
  await db.leadIntegration
    .update({ where: { id: integrationId }, data: { lastError: message.slice(0, 500), lastErrorAt: new Date() } })
    .catch(() => undefined);
}

/** The lead source a Meta lead goes to: Instagram ads to "Instagram", the rest to "Meta Ads". */
export async function metaSourceId(platform: string | undefined) {
  const sources = await db.leadSource.findMany({ where: { key: { in: ["instagram", "meta_ads"] } }, select: { id: true, key: true } });
  const instagram = sources.find((source) => source.key === "instagram")?.id ?? null;
  const metaAds = sources.find((source) => source.key === "meta_ads")?.id ?? null;
  return platform?.toLowerCase().startsWith("ig") ? (instagram ?? metaAds) : (metaAds ?? instagram);
}

// ---------- reading answers

const NAME_KEYS = ["full_name", "fullname", "name", "your_name", "student_name"];
const FIRST_KEYS = ["first_name", "firstname"];
const LAST_KEYS = ["last_name", "lastname", "surname"];
const PHONE_KEYS = ["phone_number", "phone", "mobile", "mobile_number", "whatsapp", "whatsapp_number", "contact_number"];
const EMAIL_KEYS = ["email", "email_address", "work_email"];
const CITY_KEYS = ["city", "location", "town"];

const keyOf = (label: string) => label.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

/** Picks name, phone, email and city out of a form's answers, whatever the form calls them. */
export function pickContact(answers: [string, string][]) {
  const find = (keys: string[]) => answers.find(([label]) => keys.includes(keyOf(label)))?.[1];
  const first = find(FIRST_KEYS);
  const last = find(LAST_KEYS);
  return {
    name: find(NAME_KEYS) ?? ([first, last].filter(Boolean).join(" ") || null),
    phone: find(PHONE_KEYS) ?? null,
    email: find(EMAIL_KEYS) ?? null,
    city: find(CITY_KEYS) ?? null,
  };
}

/** Readable labels for answers such as "phone_number". */
export function readableLabel(label: string) {
  const text = label.replace(/[_-]+/g, " ").trim();
  return text ? text[0].toUpperCase() + text.slice(1) : label;
}

export type IntegrationSettings = { pageId?: string; pageName?: string; subscribed?: boolean };
export const settingsOf = (value: Prisma.JsonValue) => (value && typeof value === "object" ? value : {}) as IntegrationSettings;
