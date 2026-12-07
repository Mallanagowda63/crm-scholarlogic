// Fee emails to students, sent through Resend (the same sender the LMS uses):
//   1. When a fee plan is set up: the instalment schedule.
//   2. Two days before an instalment is due (if it isn't fully paid): a reminder.
// Each email is sent once (FeePlan.scheduleEmailedAt, Instalment.reminderEmailedAt) and logged on the
// student's timeline. Runs from scripts/sync-lms.mjs every few minutes.
//
// Settings (.env): RESEND_API_KEY, EMAIL_FROM (e.g. "ScholarLogic <noreply@scholarlogiclms.in>"),
// EMAIL_REPLY_TO (optional), FEE_REMINDER_DAYS (default 2). Without RESEND_API_KEY nothing is sent.

const REMINDER_DAYS = Math.max(0, Number(process.env.FEE_REMINDER_DAYS ?? 2) || 0);
const DAY = 24 * 60 * 60 * 1000;
const IST = 330 * 60 * 1000;

/** The calendar day in India, such as "2026-12-07". */
const indiaDay = (d) => new Date(new Date(d).getTime() + IST).toISOString().slice(0, 10);
const daysBetween = (fromKey, toKey) => Math.round((Date.parse(toKey) - Date.parse(fromKey)) / DAY);
const rupees = (paise) =>
  `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const longDate = (d) =>
  new Date(d).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "long", year: "numeric" });
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || ""));

/** What's still owed on each instalment: payments count toward the earliest instalments first. */
function outstanding(plan) {
  let paid = plan.payments.reduce((sum, p) => sum + p.amount, 0);
  return plan.instalments.map((i) => {
    const covered = Math.min(paid, i.amount);
    paid -= covered;
    return { ...i, left: i.amount - covered };
  });
}

async function send({ to, subject, html, text }) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM || "ScholarLogic <noreply@scholarlogiclms.in>",
      to: [to],
      ...(process.env.EMAIL_REPLY_TO ? { reply_to: process.env.EMAIL_REPLY_TO } : {}),
      subject,
      html,
      text,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Resend answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
}

function layout(org, title, bodyHtml) {
  const contact = [org.phone && `Phone: ${esc(org.phone)}`, org.email && `Email: ${esc(org.email)}`].filter(Boolean).join(" · ");
  return `<!doctype html><html><body style="margin:0;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#1f2937">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;overflow:hidden">
<tr><td style="background:${esc(org.primaryColor || "#4F46E5")};padding:18px 24px;color:#ffffff;font-size:18px;font-weight:bold">${esc(org.name)}</td></tr>
<tr><td style="padding:24px"><h1 style="margin:0 0 16px;font-size:20px">${esc(title)}</h1>${bodyHtml}</td></tr>
<tr><td style="padding:16px 24px;background:#f9fafb;color:#6b7280;font-size:12px">${contact || esc(org.name)}<br>This is an automatic message about your fees.</td></tr>
</table></td></tr></table></body></html>`;
}

function scheduleTable(rows, highlightId) {
  const tr = rows
    .map(
      (i) => `<tr style="${i.id === highlightId ? "background:#eef2ff;font-weight:bold" : ""}">
<td style="padding:8px;border-bottom:1px solid #e5e7eb">Instalment ${i.sequence}</td>
<td style="padding:8px;border-bottom:1px solid #e5e7eb">${longDate(i.dueDate)}</td>
<td style="padding:8px;border-bottom:1px solid #e5e7eb;text-align:right">${rupees(i.amount)}</td>
<td style="padding:8px;border-bottom:1px solid #e5e7eb;text-align:right">${i.left === 0 ? "Paid" : i.left < i.amount ? `${rupees(i.left)} left` : "Due"}</td></tr>`,
    )
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:14px;margin:12px 0">
<tr style="color:#6b7280;font-size:12px;text-align:left"><th style="padding:8px">Instalment</th><th style="padding:8px">Due date</th><th style="padding:8px;text-align:right">Amount</th><th style="padding:8px;text-align:right">Status</th></tr>${tr}</table>`;
}

/** Sends any fee emails that are due. Returns how many went out. */
export async function sendFeeEmails(db) {
  const counts = { schedules: 0, reminders: 0, failed: 0 };
  if (!process.env.RESEND_API_KEY) return counts;

  const org = (await db.orgSettings.findUnique({ where: { id: "default" } })) ?? { name: "ScholarLogic" };
  const today = indiaDay(Date.now());
  const plans = await db.feePlan.findMany({
    where: {
      cancelledAt: null,
      student: { deletedAt: null, email: { not: null } },
      OR: [
        { scheduleEmailedAt: null },
        {
          instalments: {
            some: { cancelledAt: null, reminderEmailedAt: null, dueDate: { gte: new Date(Date.now() - DAY), lte: new Date(Date.now() + (REMINDER_DAYS + 1) * DAY) } },
          },
        },
      ],
    },
    include: {
      student: { select: { id: true, name: true, email: true } },
      course: { select: { name: true } },
      instalments: { where: { cancelledAt: null }, orderBy: { sequence: "asc" } },
      payments: { where: { deletedAt: null }, select: { amount: true } },
    },
  });

  for (const plan of plans) {
    const { student } = plan;
    if (!validEmail(student.email)) continue;
    const rows = outstanding(plan);
    const total = rows.reduce((sum, i) => sum + i.amount, 0);
    const balance = rows.reduce((sum, i) => sum + i.left, 0);
    // Instalments due within the reminder window, still owing money, not yet reminded
    const dueSoon = rows.filter((i) => {
      const days = daysBetween(today, indiaDay(i.dueDate));
      return !i.reminderEmailedAt && i.left > 0 && days >= 0 && days <= REMINDER_DAYS;
    });

    try {
      if (!plan.scheduleEmailedAt) {
        const html = layout(
          org,
          "Your fee plan",
          `<p>Dear ${esc(student.name)},</p>
<p>Your fee plan for <b>${esc(plan.course.name)}</b> is ready. Total payable: <b>${rupees(total)}</b> (including GST)${plan.discountAmount ? `, after a discount of ${rupees(plan.discountAmount)}` : ""}.</p>
${scheduleTable(rows)}
<p>We'll email you a reminder ${REMINDER_DAYS} days before each due date.</p><p>Thank you,<br>${esc(org.name)}</p>`,
        );
        const text = `Dear ${student.name},\nYour fee plan for ${plan.course.name} is ready. Total payable ${rupees(total)} (including GST).\n${rows
          .map((i) => `Instalment ${i.sequence}: ${rupees(i.amount)} due ${longDate(i.dueDate)}`)
          .join("\n")}\nWe'll email you a reminder ${REMINDER_DAYS} days before each due date.\n${org.name}`;
        await send({ to: student.email, subject: `Your fee plan for ${plan.course.name}`, html, text });
        await db.$transaction([
          db.feePlan.update({ where: { id: plan.id }, data: { scheduleEmailedAt: new Date() } }),
          // The schedule already shows what's due in the next few days, so no separate reminder for those.
          db.instalment.updateMany({ where: { id: { in: dueSoon.map((i) => i.id) } }, data: { reminderEmailedAt: new Date() } }),
          db.activity.create({
            data: { studentId: student.id, type: "EMAIL", body: `Fee plan emailed to ${student.email}: ${rows.length} instalments, ${rupees(total)} in all.` },
          }),
        ]);
        counts.schedules++;
        continue;
      }

      for (const inst of dueSoon) {
        const days = daysBetween(today, indiaDay(inst.dueDate));
        const when = days === 0 ? "today" : days === 1 ? "tomorrow" : `on ${longDate(inst.dueDate)}`;
        const html = layout(
          org,
          "Fee reminder",
          `<p>Dear ${esc(student.name)},</p>
<p>This is a reminder that <b>instalment ${inst.sequence} of ${rupees(inst.left)}</b> for <b>${esc(plan.course.name)}</b> is due <b>${when}</b>${days > 1 ? "" : ` (${longDate(inst.dueDate)})`}.</p>
${scheduleTable(rows, inst.id)}
<p>Balance on your plan: <b>${rupees(balance)}</b>. If you've already paid, please ignore this email.</p><p>Thank you,<br>${esc(org.name)}</p>`,
        );
        const text = `Dear ${student.name},\nInstalment ${inst.sequence} of ${rupees(inst.left)} for ${plan.course.name} is due ${when} (${longDate(inst.dueDate)}).\nBalance on your plan: ${rupees(balance)}. If you've already paid, please ignore this email.\n${org.name}`;
        await send({ to: student.email, subject: `Fee reminder: ${rupees(inst.left)} due ${when}`, html, text });
        await db.$transaction([
          db.instalment.update({ where: { id: inst.id }, data: { reminderEmailedAt: new Date() } }),
          db.activity.create({
            data: { studentId: student.id, type: "EMAIL", body: `Fee reminder emailed to ${student.email}: instalment ${inst.sequence}, ${rupees(inst.left)} due ${longDate(inst.dueDate)}.` },
          }),
        ]);
        counts.reminders++;
      }
    } catch (error) {
      counts.failed++;
      console.error(`${new Date().toISOString()} Fee email to ${student.email} failed:`, error?.message ?? error);
    }
  }
  return counts;
}
