import logger from "../config/logger.js";
import type { BillingSettings, ReminderKind, ReminderTrigger } from "../../generated/prisma/client.js";
import {
  createReminderLog,
  findReminderCandidates,
  upsertAutoReminderLog,
  type DueRow,
} from "../repositories/billing.repository.js";
import { getBillingSettings } from "../repositories/billing-settings.repository.js";
import { planPriceFor } from "../repositories/subscription.repository.js";
import { computeTax, formatIstDate } from "../utils/billing-tax.js";
import { sendBillingEmail } from "./email.service.js";

// Payment reminders. E-mail only for now; WhatsApp is added with messaging.
// Automatic reminders go out N days before a paid period or trial ends
// (BillingSettings.reminderDaysBefore). Staff can also send one by hand.

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_AUTO_ATTEMPTS = 3;
const BATCH_SIZE = 200;
const BRAND = "Koowner";

type DueRowCore = Omit<DueRow, "reminders">;

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

// What renewing would cost now: the scheduled plan if any, else the current one.
export const renewalAmount = (row: DueRowCore, settings: BillingSettings) => {
  if (row.billingCycle === "TRIAL") return null;

  const plan = row.scheduledPlan ?? row.plan;
  const cycle = (row.scheduledBillingCycle ?? row.billingCycle) as "MONTHLY" | "YEARLY";

  try {
    const price = planPriceFor(plan as Parameters<typeof planPriceFor>[0], cycle);
    const tax = computeTax(price, settings, row.branch.state ?? row.branch.admin.adminProfile?.state);

    return {
      plan: { id: plan.id, code: plan.code, name: plan.name, isActive: plan.isActive },
      billingCycle: cycle,
      currency: plan.currency,
      price: tax.taxable,
      tax: tax.tax,
      total: tax.total,
    };
  } catch {
    return null; // plan no longer offers this cycle
  }
};

const buildMessage = (kind: ReminderKind, row: DueRowCore, settings: BillingSettings) => {
  const owner = row.branch.admin.name;
  const branch = row.branch.name;
  const plan = row.plan.name;
  const renewal = renewalAmount(row, settings);
  const amountLine = renewal
    ? `Amount to renew (${renewal.plan.name}, ${renewal.billingCycle.toLowerCase()}): ${renewal.currency} ${renewal.total.toFixed(2)}${renewal.tax.greaterThan(0) ? " incl. GST" : ""}.`
    : null;
  const contact = [settings.email, settings.phone].filter(Boolean).join(" / ");
  const contactLine = contact
    ? `To pay or for help, contact us at ${contact}.`
    : `To pay or for help, reply to this e-mail.`;

  let subject: string;
  let lines: string[];

  switch (kind) {
    case "TRIAL_ENDING":
      subject = `${BRAND}: your free trial for ${branch} ends on ${formatIstDate(row.endsAt)}`;
      lines = [
        `Your free trial of the ${plan} plan for ${branch} ends on ${formatIstDate(row.endsAt)}.`,
        `Choose a plan before then to keep the branch running without a break.`,
      ];
      break;
    case "DUE_SOON":
      subject = `${BRAND}: renewal due for ${branch} on ${formatIstDate(row.endsAt)}`;
      lines = [
        `Your ${plan} plan for ${branch} ends on ${formatIstDate(row.endsAt)}.`,
        ...(amountLine ? [amountLine] : []),
        `Please renew before that date to keep the branch running.`,
      ];
      break;
    case "PAST_DUE":
      subject = `${BRAND}: payment overdue for ${branch}`;
      lines = [
        `Your ${plan} plan for ${branch} ended on ${formatIstDate(row.endsAt)} and has not been renewed.`,
        row.graceEndsAt
          ? `The branch keeps working until ${formatIstDate(row.graceEndsAt)}. After that it becomes inactive.`
          : `The branch will become inactive soon.`,
        ...(amountLine ? [amountLine] : []),
      ];
      break;
    case "EXPIRED":
      subject = `${BRAND}: ${branch} is inactive - renew to continue`;
      lines = [
        `Your ${plan} plan for ${branch} has ended and the branch is now inactive.`,
        `Renew to continue using it. Your data is kept.`,
        ...(amountLine ? [amountLine] : []),
      ];
      break;
  }

  const text = [`Hello ${owner},`, "", ...lines, "", contactLine, "", `${BRAND} Team`].join("\n");
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto;">
      <h2>${BRAND}</h2>
      <p>Hello ${escapeHtml(owner)},</p>
      ${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("\n      ")}
      <p>${escapeHtml(contactLine)}</p>
      <p>${BRAND} Team</p>
    </div>`;

  return { subject, text, html };
};

const deliver = async (kind: ReminderKind, row: DueRowCore, settings: BillingSettings) => {
  const recipient = row.branch.admin.email;

  try {
    await sendBillingEmail({ to: recipient, ...buildMessage(kind, row, settings) });
    return { recipient, status: "SENT" as const, error: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error({ err: error, subscriptionId: row.id, kind }, "Billing reminder e-mail failed");
    return { recipient, status: "FAILED" as const, error: message.slice(0, 500) };
  }
};

// Send one reminder now (the "Remind" button).
export const sendManualReminder = async (kind: ReminderKind, row: DueRow, actorId: string) => {
  const settings = await getBillingSettings();
  const result = await deliver(kind, row, settings);

  return createReminderLog({
    subscriptionId: row.id,
    branchId: row.branch.id,
    adminId: row.branch.admin.id,
    kind,
    trigger: "MANUAL" satisfies ReminderTrigger,
    channel: "EMAIL",
    daysBefore: null,
    ...result,
    sentById: actorId,
  });
};

// The reminder day a subscription is at: the smallest configured day that is
// at least the days left. 6.5 days left with [7, 3, 1] -> 7.
export const reminderDayFor = (daysLeft: number, days: number[]) =>
  [...days].sort((a, b) => a - b).find((day) => daysLeft <= day) ?? null;

// Run by the subscription job.
export const sendDueReminders = async (now: Date) => {
  const settings = await getBillingSettings();

  if (!settings.remindersEnabled || settings.reminderDaysBefore.length === 0) return { sent: 0, failed: 0 };

  const maxDays = Math.max(...settings.reminderDaysBefore);
  const candidates = await findReminderCandidates(now, maxDays, BATCH_SIZE);
  let sent = 0;
  let failed = 0;

  for (const candidate of candidates) {
    const daysLeft = (candidate.endsAt.getTime() - now.getTime()) / DAY_MS;
    const day = reminderDayFor(daysLeft, settings.reminderDaysBefore);

    if (day === null) continue;

    // Already reminded at this day or a later one (fewer days left)?
    const done = candidate.reminders.some(
      (reminder) => reminder.daysBefore !== null && reminder.daysBefore <= day && reminder.status === "SENT"
    );
    const gaveUp = candidate.reminders.some(
      (reminder) => reminder.daysBefore === day && reminder.attempts >= MAX_AUTO_ATTEMPTS
    );

    if (done || gaveUp) continue;

    const kind: ReminderKind = candidate.billingCycle === "TRIAL" ? "TRIAL_ENDING" : "DUE_SOON";
    const result = await deliver(kind, candidate, settings);

    try {
      await upsertAutoReminderLog({
        subscriptionId: candidate.id,
        branchId: candidate.branch.id,
        adminId: candidate.branch.admin.id,
        kind,
        trigger: "AUTO",
        channel: "EMAIL",
        daysBefore: day,
        ...result,
        sentById: null,
      });
    } catch (error) {
      logger.error({ err: error, subscriptionId: candidate.id }, "Failed to log billing reminder");
    }

    if (result.status === "SENT") sent++;
    else failed++;
  }

  return { sent, failed };
};
