"use client";

import { CheckCircle2, Copy, ExternalLink, Link2, Loader2, PlugZap, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { FormField } from "@/components/shared/form-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  disconnectIntegration,
  saveMetaIntegration,
  startIntegration,
  type IntegrationResult,
} from "@/server/actions/integrations";
import type { IntegrationView } from "@/server/lead-integration-views";

export type SourceConnection = { kind: "meta" | "google_ads" | "webhook"; view: IntegrationView | null };

const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
    : null;

async function run(action: Promise<IntegrationResult>, success?: string) {
  const result = await action.catch(() => ({ ok: false, error: "Something went wrong. Please try again." }) as const);
  if (result.ok) toast.success(result.message ?? success ?? "Saved");
  else toast.error(result.error);
  return result.ok;
}

/** The Connect button on a lead source row, and its dialog. */
export function SourceConnect({ source, connection }: { source: { id: string; name: string }; connection: SourceConnection }) {
  const [open, setOpen] = useState(false);
  const { view, kind } = connection;
  const ready = Boolean(view?.connected && view.isActive);

  return (
    <>
      <Button
        variant={ready ? "outline" : "ghost"}
        size="sm"
        className="h-8"
        aria-label={`${ready ? "Connected: " : "Connect "}${source.name}`}
        onClick={() => setOpen(true)}
      >
        {ready ? <CheckCircle2 className="text-emerald-600" aria-hidden /> : <PlugZap aria-hidden />}
        {ready ? "Connected" : "Connect"}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Connect {source.name}</DialogTitle>
            <DialogDescription>{INTRO[kind]}</DialogDescription>
          </DialogHeader>
          {view ? (
            <ConnectionBody source={source} kind={kind} view={view} />
          ) : (
            <StartPanel sourceId={source.id} kind={kind} />
          )}
          <DialogFooter className="sm:justify-between">
            {view ? <DisconnectButton sourceId={source.id} name={kind === "meta" ? "Meta (Facebook & Instagram)" : source.name} /> : <span />}
            <Button variant="outline" size="lg" onClick={() => setOpen(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

const INTRO: Record<SourceConnection["kind"], string> = {
  meta: "Leads from your Facebook and Instagram lead forms come straight into the CRM. Instagram ads are filed under Instagram, Facebook ads under Meta Ads. Both rows share this one connection.",
  google_ads: "Leads from your Google Ads lead forms come straight into the CRM under Google Ads.",
  webhook: "Any form that can send its answers to a web address (your website's enquiry form, Zapier, Make, Pabbly, JustDial and similar) can add leads under this source.",
};

function StartPanel({ sourceId, kind }: { sourceId: string; kind: SourceConnection["kind"] }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  return (
    <div className="space-y-3 rounded-lg border bg-muted/40 p-4 text-sm">
      <p>
        {kind === "meta"
          ? "Press Start to get the Callback URL and Verify token to paste into Meta. Then you'll paste the App secret and Page access token from Meta here."
          : kind === "google_ads"
            ? "Press Start to get the Webhook URL and Key to paste into your Google Ads lead form."
            : "Press Start to get the web address your form should send its answers to."}
      </p>
      <Button
        size="lg"
        disabled={isPending}
        onClick={() =>
          startTransition(async () => {
            if (await run(startIntegration(sourceId), "Ready. Follow the steps below.")) router.refresh();
          })
        }
      >
        {isPending ? <Loader2 className="animate-spin" aria-hidden /> : <Link2 aria-hidden />}
        Start
      </Button>
    </div>
  );
}

function Status({ view, kind }: { view: IntegrationView; kind: SourceConnection["kind"] }) {
  return (
    <div className="space-y-1.5 rounded-lg border p-3 text-sm" aria-label="Connection status">
      <div className="flex flex-wrap items-center gap-2">
        {view.connected ? (
          <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">Connected</Badge>
        ) : (
          <Badge variant="outline">Waiting for the details from Meta</Badge>
        )}
        {kind === "meta" && view.pageName && (
          <span className="text-muted-foreground">
            Page: {view.pageName} ({view.pageId}){view.subscribed ? ", subscribed to leads" : ", not subscribed to leads yet"}
          </span>
        )}
      </div>
      <p className="text-muted-foreground">
        {view.leadCount === 0 ? "No leads received yet." : `${view.leadCount} ${view.leadCount === 1 ? "lead" : "leads"} received, the last on ${when(view.lastLeadAt)}.`}
        {view.lastTestAt && ` ${kind === "meta" ? "Meta verified the address" : "Test received"} on ${when(view.lastTestAt)}.`}
      </p>
      {view.lastError && (
        <p className="flex items-start gap-1.5 text-destructive">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            {when(view.lastErrorAt)}: {view.lastError}
          </span>
        </p>
      )}
    </div>
  );
}

function CopyField({ id, label, value }: { id: string; label: string; value: string }) {
  return (
    <FormField id={id} label={label}>
      <div className="flex gap-2">
        <Input id={id} readOnly value={value} className="h-10 font-mono text-xs" onFocus={(event) => event.target.select()} />
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="h-10"
          aria-label={`Copy ${label}`}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              toast.success(`${label} copied`);
            } catch {
              const input = document.getElementById(id) as HTMLInputElement | null;
              input?.select();
              toast.message("Press Ctrl+C (or ⌘C) to copy");
            }
          }}
        >
          <Copy aria-hidden />
          Copy
        </Button>
      </div>
    </FormField>
  );
}

function ConnectionBody({ source, kind, view }: { source: { id: string; name: string }; kind: SourceConnection["kind"]; view: IntegrationView }) {
  return (
    <div className="space-y-4">
      <Status view={view} kind={kind} />
      {kind === "meta" && <MetaPanel view={view} />}
      {kind === "google_ads" && (
        <>
          <section className="space-y-3">
            <h3 className="text-sm font-semibold">Paste these into Google Ads</h3>
            <CopyField id="google-url" label="Webhook URL" value={view.hookUrl ?? ""} />
            <CopyField id="google-key" label="Key" value={view.googleKey ?? ""} />
          </section>
          <Guide steps={GOOGLE_STEPS} />
        </>
      )}
      {kind === "webhook" && (
        <>
          <section className="space-y-3">
            <h3 className="text-sm font-semibold">Send the form’s answers to this address</h3>
            <CopyField id="hook-url" label="Web address (POST)" value={view.hookUrl ?? ""} />
          </section>
          <Guide steps={webhookSteps(source.name, view.hookUrl ?? "")} />
        </>
      )}
    </div>
  );
}

function MetaPanel({ view }: { view: IntegrationView }) {
  const router = useRouter();
  const [values, setValues] = useState({ appSecret: "", pageToken: "", pageId: view.pageId ?? "" });
  const [isPending, startTransition] = useTransition();
  const set = (key: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setValues((current) => ({ ...current, [key]: event.target.value }));

  return (
    <>
      <section className="space-y-3">
        <h3 className="text-sm font-semibold">1. Copy these into Meta (Webhooks → Page)</h3>
        <CopyField id="meta-url" label="Callback URL" value={view.hookUrl ?? ""} />
        <CopyField id="meta-verify" label="Verify token" value={view.verifyToken ?? ""} />
      </section>
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          startTransition(async () => {
            if (await run(saveMetaIntegration(values))) {
              setValues((current) => ({ ...current, appSecret: "", pageToken: "" }));
              router.refresh();
            }
          });
        }}
      >
        <h3 className="text-sm font-semibold">2. Paste these from Meta</h3>
        <FormField id="meta-secret" label="App secret">
          <Input
            id="meta-secret"
            type="password"
            autoComplete="off"
            className="h-10"
            placeholder={view.hasAppSecret ? "Saved. Leave blank to keep it." : "From App settings → Basic"}
            value={values.appSecret}
            onChange={set("appSecret")}
          />
        </FormField>
        <FormField id="meta-token" label="Page access token">
          <Input
            id="meta-token"
            type="password"
            autoComplete="off"
            className="h-10"
            placeholder={view.hasPageToken ? "Saved. Leave blank to keep it." : "From the system user (never expires)"}
            value={values.pageToken}
            onChange={set("pageToken")}
          />
        </FormField>
        <FormField id="meta-page" label="Facebook Page ID (optional, checked against the token)">
          <Input id="meta-page" inputMode="numeric" className="h-10" value={values.pageId} onChange={set("pageId")} />
        </FormField>
        <Button type="submit" size="lg" disabled={isPending}>
          {isPending && <Loader2 className="animate-spin" aria-hidden />}
          Save and check with Meta
        </Button>
      </form>
      <Guide steps={META_STEPS} />
    </>
  );
}

function DisconnectButton({ sourceId, name }: { sourceId: string; name: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  return (
    <Button
      variant="ghost"
      size="lg"
      className="text-destructive"
      disabled={isPending}
      onClick={() => {
        if (!window.confirm(`Disconnect ${name}? New leads will stop coming in. Leads already received stay.`)) return;
        startTransition(async () => {
          if (await run(disconnectIntegration(sourceId), "Disconnected")) router.refresh();
        });
      }}
    >
      Disconnect
    </Button>
  );
}

// ---------- guides

type Step = { title: string; body: React.ReactNode };

function Guide({ steps }: { steps: Step[] }) {
  return (
    <details className="group rounded-lg border p-3 text-sm" open>
      <summary className="cursor-pointer font-semibold">How to get these details, step by step</summary>
      <ol className="mt-3 space-y-3">
        {steps.map((step, index) => (
          <li key={step.title} className="flex gap-3">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary-soft text-xs font-semibold text-primary-soft-foreground">
              {index + 1}
            </span>
            <div className="min-w-0 space-y-1">
              <p className="font-medium">{step.title}</p>
              <div className="space-y-1 text-muted-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:text-foreground">{step.body}</div>
            </div>
          </li>
        ))}
      </ol>
    </details>
  );
}

function Out({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-medium text-primary underline-offset-2 hover:underline">
      {children}
      <ExternalLink className="size-3" aria-hidden />
    </a>
  );
}

const META_STEPS: Step[] = [
  {
    title: "Create a Meta app (once)",
    body: (
      <p>
        Open <Out href="https://developers.facebook.com/apps">developers.facebook.com/apps</Out> with the Facebook account that manages your Page →{" "}
        <b>Create app</b> → use case <b>Other</b> → type <b>Business</b> → pick your business portfolio → <b>Create app</b>.
      </p>
    ),
  },
  {
    title: "Copy the App secret",
    body: (
      <p>
        In the app: <b>App settings → Basic</b> → next to <b>App secret</b> press <b>Show</b> (enter your Facebook password) → copy it into{" "}
        <b>App secret</b> above. While you’re there, fill in <b>Privacy policy URL</b> (your website’s privacy page) and save. Meta needs it before the app can go Live.
      </p>
    ),
  },
  {
    title: "Add the webhook",
    body: (
      <p>
        In the app’s left menu: <b>Add product → Webhooks → Set up</b>. In the dropdown choose <b>Page</b> → <b>Subscribe to this object</b> → paste the{" "}
        <b>Callback URL</b> and <b>Verify token</b> from step 1 above → <b>Verify and save</b>. Then in the list of fields find <b>leadgen</b> and press{" "}
        <b>Subscribe</b>. The status here then shows “Meta verified the address”.
      </p>
    ),
  },
  {
    title: "Make a Page access token that never expires",
    body: (
      <>
        <p>
          Open <Out href="https://business.facebook.com/settings/system-users">Business settings → Users → System users</Out> → <b>Add</b> → name it
          “ScholarLogic CRM”, role <b>Admin</b>.
        </p>
        <p>
          Select it → <b>Assign assets</b> → <b>Pages</b> → your Page → turn on <b>Full control</b> → <b>Assign</b>. Do the same under <b>Apps</b> for the app
          from step 1.
        </p>
        <p>
          Press <b>Generate new token</b> → choose the app → expiry <b>Never</b> → tick <code>pages_show_list</code>, <code>pages_read_engagement</code>,{" "}
          <code>pages_manage_metadata</code>, <code>pages_manage_ads</code>, <code>leads_retrieval</code>, <code>ads_management</code> → <b>Generate</b>.
        </p>
        <p>
          This token is for the business, not the Page yet. Open{" "}
          <Out href="https://developers.facebook.com/tools/explorer">Graph API Explorer</Out>, paste it in <b>Access token</b>, run <code>me/accounts</code>, and
          copy the <code>access_token</code> shown next to your Page. Paste <b>that</b> into <b>Page access token</b> above.
        </p>
      </>
    ),
  },
  {
    title: "Find the Page ID (optional)",
    body: (
      <p>
        On your Facebook Page: <b>About → Page transparency</b> shows the Page ID. It’s also in the <code>me/accounts</code> answer as <code>id</code>. If you
        leave it blank, the CRM reads it from the token.
      </p>
    ),
  },
  {
    title: "Save and check",
    body: (
      <p>
        Press <b>Save and check with Meta</b>. The CRM checks the token and subscribes your Page to new leads by itself. You should see “Connected to the Page …”.
      </p>
    ),
  },
  {
    title: "Give the CRM access to leads",
    body: (
      <p>
        In <Out href="https://business.facebook.com/settings/leads-accesses">Business settings → Integrations → Leads access</Out> pick your Page and make sure
        the app and the system user are listed (add them under <b>CRMs</b> / <b>People</b> if not). Then in the app dashboard switch <b>App mode</b> to <b>Live</b>.
      </p>
    ),
  },
  {
    title: "Send a test lead",
    body: (
      <p>
        Open the <Out href="https://developers.facebook.com/tools/lead-ads-testing">Lead Ads Testing Tool</Out> → choose your Page and a lead form →{" "}
        <b>Create lead</b>. Within a minute it appears in <b>Leads</b> with source Meta Ads, and the count above goes up. Instagram lead ads work the same way as
        long as your Instagram account is connected to this Page. They arrive with source Instagram.
      </p>
    ),
  },
];

const GOOGLE_STEPS: Step[] = [
  {
    title: "Open your lead form in Google Ads",
    body: (
      <p>
        Sign in to <Out href="https://ads.google.com">ads.google.com</Out> → <b>Campaigns</b> → <b>Assets</b> → <b>Lead forms</b> (or open the campaign →{" "}
        <b>Assets</b> → <b>+</b> → <b>Lead form</b> to make one). Open the lead form and press the pencil to edit it.
      </p>
    ),
  },
  {
    title: "Find the webhook option",
    body: (
      <p>
        Scroll down to <b>Lead delivery options</b> (sometimes called <b>Export leads from Google Ads</b>) → <b>Other data integration options</b> →{" "}
        <b>Webhook integration</b>.
      </p>
    ),
  },
  {
    title: "Paste the Webhook URL and Key",
    body: (
      <p>
        Copy <b>Webhook URL</b> and <b>Key</b> from the top of this box into the two fields in Google Ads.
      </p>
    ),
  },
  {
    title: "Send test data",
    body: (
      <p>
        Press <b>Send test data</b> in Google Ads. Google should show a green “successful” message, and the status above shows “Test received”. Test leads aren’t added
        to the CRM.
      </p>
    ),
  },
  {
    title: "Save the lead form",
    body: (
      <p>
        Press <b>Save</b>. From now on every lead from this form arrives in <b>Leads</b> within seconds, with source Google Ads, assigned to a counsellor. Repeat
        steps 1 to 5 for each lead form, using the same URL and Key.
      </p>
    ),
  },
];

function webhookSteps(sourceName: string, url: string): Step[] {
  return [
    {
      title: "Point your form at the address above",
      body: (
        <p>
          In your form tool (website form plugin, Zapier, Make, Pabbly, JustDial and similar) add a <b>Webhook</b> / <b>POST</b> action and paste the web
          address above. Every lead it sends is added under <b>{sourceName}</b>.
        </p>
      ),
    },
    {
      title: "Name the fields",
      body: (
        <p>
          Send the answers as JSON or as a normal form. The CRM picks out <code>name</code> (or <code>first_name</code> + <code>last_name</code>),{" "}
          <code>phone</code>, <code>email</code> and <code>city</code>. It needs a phone or an email. Every other field (course, message…) is kept as a note on
          the lead.
        </p>
      ),
    },
    {
      title: "Test it",
      body: (
        <>
          <p>Send one test lead. It appears in Leads straight away and the count above goes up. From a computer you can also test with:</p>
          <pre className="overflow-x-auto rounded bg-muted p-2 text-xs text-foreground">
            {`curl -X POST "${url}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"name":"Test Lead","phone":"9876543210","course":"Data Science"}'`}
          </pre>
        </>
      ),
    },
  ];
}
