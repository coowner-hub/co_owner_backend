import logger from "../config/logger.js";
import prisma from "../config/db.js";
import { Prisma } from "../../generated/prisma/client.js";
import type { MarketingCampaign } from "../../generated/prisma/client.js";
import { WhatsAppApiError, sendTemplateMessage, toWhatsAppNumber, whatsappConfigured } from "../integrations/whatsapp.js";
import {
  addTenantCredit,
  countCampaignMessagesSince,
  createCampaignMessageLog,
  findCampaignLoggedCustomerIds,
  findCampaigns,
  findDueCampaigns,
  findTenantMessagingSettings,
  findTenantMessagingSettingsFor,
  transitionCampaign,
} from "../repositories/campaign.repository.js";
import { getMessagingSettings } from "../repositories/messaging.repository.js";
import { approveCampaign, checksFor, dailyLimitFor, istDayStart, resolveAudience } from "./campaign.service.js";
import { sendNoticeEmail } from "./email.service.js";

const ZERO = new Prisma.Decimal(0);

const hold = (campaign: MarketingCampaign, reason: string) =>
  campaign.holdReason === reason
    ? Promise.resolve()
    : prisma.marketingCampaign.update({ where: { id: campaign.id }, data: { holdReason: reason } }).then(() => undefined);

const firstName = (name: string) => name.trim().split(/\s+/)[0] || "there";

// Closes a campaign: what was paid for but not sent becomes credit.
const finishCampaign = async (campaign: MarketingCampaign, status: "SENT" | "FAILED", note?: string) => {
  const [sent, logged] = await Promise.all([
    prisma.messageLog.count({ where: { campaignId: campaign.id, providerMessageId: { not: null } } }),
    prisma.messageLog.count({ where: { campaignId: campaign.id } }),
  ]);
  const price = campaign.pricePerMessage ?? ZERO;
  const paidFor = campaign.paymentStatus === "PAID" || campaign.paymentStatus === "NOT_REQUIRED";
  const unsent = Math.max(campaign.recipientCount - sent, 0);
  const credit = paidFor ? price.mul(unsent) : ZERO;

  await prisma.$transaction(async (tx) => {
    const changed = await transitionCampaign(campaign.id, ["SENDING", "SCHEDULED"], {
      status,
      sentAt: new Date(),
      sentCount: sent,
      skippedCount: Math.max(campaign.recipientCount - sent, logged - sent),
      holdReason: note ?? null,
      creditIssued: { increment: credit },
    }, tx);
    if (changed && credit.greaterThan(0)) await addTenantCredit(campaign.adminId, credit, tx);
  });

  return { sent, credit };
};

const sendOne = async (
  campaign: MarketingCampaign,
  template: { id: string; name: string; language: string; bodyText: string },
  customer: { id: string; name: string; phone: string },
  countryCode: string
) => {
  const to = toWhatsAppNumber(customer.phone, countryCode);
  const variables = template.bodyText.includes("{{1}}") ? [firstName(customer.name)] : [];
  const base = {
    adminId: campaign.adminId,
    branchId: campaign.branchId,
    templateId: template.id,
    templateName: template.name,
    campaignId: campaign.id,
    customerId: customer.id,
    recipient: to ?? customer.phone,
    variables,
  };

  if (!to) {
    await createCampaignMessageLog({ ...base, status: "FAILED", errorMessage: "Invalid phone number", failedAt: new Date() });
    return false;
  }

  try {
    const providerMessageId = await sendTemplateMessage({
      to,
      templateName: template.name,
      language: template.language,
      bodyParams: variables,
    });
    await createCampaignMessageLog({ ...base, status: "SENT", providerMessageId, sentAt: new Date() });
    return true;
  } catch (error) {
    const apiError = error instanceof WhatsAppApiError ? error : null;
    await createCampaignMessageLog({
      ...base,
      status: "FAILED",
      errorCode: apiError?.code ?? null,
      errorMessage: (apiError?.message ?? "Could not send").slice(0, 500),
      failedAt: new Date(),
    });
    return false;
  }
};

// Sends (or continues) one due campaign, within the tenant's daily limit.
const processCampaign = async (campaign: MarketingCampaign, now: Date) => {
  const settings = await getMessagingSettings();

  if (!settings.whatsappEnabled || !whatsappConfigured()) return hold(campaign, "WhatsApp sending is turned off");

  const own = await findTenantMessagingSettings(campaign.adminId);
  if (own?.marketingStatus === "PAUSED") return hold(campaign, "Marketing is paused for this business");

  const template = campaign.templateId ? await prisma.messageTemplate.findUnique({ where: { id: campaign.templateId } }) : null;
  if (!template || template.status === "REJECTED" || template.status === "DISABLED") {
    await finishCampaign(campaign, "FAILED", "WhatsApp did not approve the message template");
    return;
  }
  if (template.status !== "APPROVED") return hold(campaign, "Waiting for WhatsApp to approve the template");

  const limit = dailyLimitFor(own?.dailyLimit, settings);
  const remainingToday = limit - (await countCampaignMessagesSince(campaign.adminId, istDayStart(now)));
  if (remainingToday <= 0) return hold(campaign, "Daily limit reached; sending continues tomorrow");

  if (campaign.status === "SCHEDULED") {
    const claimed = await transitionCampaign(campaign.id, ["SCHEDULED"], { status: "SENDING", sendingStartedAt: now, holdReason: null });
    if (!claimed) return; // another process took it
  }

  const [audience, done] = await Promise.all([
    resolveAudience(campaign, settings.defaultCountryCode, now),
    findCampaignLoggedCustomerIds(campaign.id),
  ]);
  const paidLeft = campaign.recipientCount - done.size; // never send more than was paid for
  const batch = audience.filter((customer) => !done.has(customer.id)).slice(0, Math.max(0, Math.min(paidLeft, remainingToday)));

  for (const customer of batch) {
    await sendOne(campaign, template, customer, settings.defaultCountryCode);
  }

  const leftInAudience = audience.filter((customer) => !done.has(customer.id)).length - batch.length;
  if (paidLeft - batch.length > 0 && leftInAudience > 0) {
    await prisma.marketingCampaign.update({
      where: { id: campaign.id },
      data: { holdReason: "Daily limit reached; sending continues tomorrow" },
    });
    return;
  }

  const { sent, credit } = await finishCampaign(campaign, "SENT");
  const tenant = await prisma.user.findUnique({ where: { id: campaign.adminId }, select: { name: true, email: true } });
  if (tenant?.email) {
    sendNoticeEmail({
      to: tenant.email,
      subject: `Your WhatsApp campaign "${campaign.name}" was sent`,
      greetingName: tenant.name,
      paragraphs: [
        `${sent} of ${campaign.recipientCount} messages were sent.`,
        ...(credit.greaterThan(0) ? [`INR ${credit.toFixed(2)} for messages that could not be sent was added to your Koowner credit.`] : []),
      ],
    }).catch((error) => logger.warn({ err: error, campaignId: campaign.id }, "Campaign sent e-mail failed"));
  }
};

// Campaigns of tenants on auto-approval whose checks now pass (e.g. WhatsApp
// approved the template after submission).
const autoApprove = async () => {
  const auto = await prisma.tenantMessagingSettings.findMany({
    where: { approvalMode: "AUTO_IF_CHECKS_PASS" },
    select: { adminId: true },
  });
  if (auto.length === 0) return 0;

  const pending = await findCampaigns(
    { status: "PENDING_REVIEW", adminId: { in: auto.map((row) => row.adminId) }, template: { status: "APPROVED" } },
    [{ submittedAt: "asc" }],
    50
  );
  const own = new Map((await findTenantMessagingSettingsFor(pending.map((row) => row.adminId))).map((row) => [row.adminId, row]));
  let approved = 0;

  const live = await checksFor(pending);

  for (const campaign of pending) {
    if (own.get(campaign.adminId)?.marketingStatus === "PAUSED" || !live.get(campaign.id)?.allPassed) continue;
    try {
      await approveCampaign(campaign.id, null, { auto: true });
      approved++;
    } catch (error) {
      logger.warn({ err: error, campaignId: campaign.id }, "Auto-approval failed");
    }
  }
  return approved;
};

export const runCampaignSender = async (now = new Date()) => {
  const autoApproved = await autoApprove();
  const due = await findDueCampaigns(now);
  let processed = 0;

  for (const campaign of due) {
    try {
      await processCampaign(campaign, now);
      processed++;
    } catch (error) {
      logger.error({ err: error, campaignId: campaign.id }, "Campaign sending failed");
    }
  }

  return { autoApproved, due: due.length, processed };
};
