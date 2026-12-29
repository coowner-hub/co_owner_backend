import { handleIncomingMessage } from "./campaign.service.js";
import logger from "../config/logger.js";
import prisma from "../config/db.js";
import { Prisma } from "../../generated/prisma/client.js";
import type { WebhookEventStatus, WebhookSource } from "../../generated/prisma/client.js";
import type { WebhookEventListQuery } from "../schemas/system.schema.js";
import { runInBackground } from "../utils/background-task.js";
import ConflictError from "../utils/errors/conflict-error.js";
import NotFoundError from "../utils/errors/not-found-error.js";
import { getPagination, getPaginationMeta } from "../utils/pagination.js";
import { applyStatusUpdate, applyTemplateStatusUpdate } from "./messaging.service.js";
import { handleRazorpayEvent, type EventOutcome } from "./razorpay-billing.service.js";

// Webhooks are stored first (so nothing is lost and duplicates are dropped),
// answered at once, then processed in the background. A failed event can be
// retried from the system-status page.

export const ingestWebhook = async (input: {
  source: WebhookSource;
  eventId: string | null;
  eventType: string;
  payload: unknown;
}) => {
  try {
    const event = await prisma.webhookEvent.create({
      data: {
        source: input.source,
        eventId: input.eventId,
        eventType: input.eventType.slice(0, 100),
        payload: input.payload as Prisma.InputJsonValue,
      },
    });

    runInBackground(`webhook.${input.source.toLowerCase()}`, async () => {
      await processWebhookEvent(event.id);
    });
    return { id: event.id, duplicate: false };
  } catch (error) {
    // Razorpay sends the same event again if we were slow: already have it.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { id: null, duplicate: true };
    }
    throw error;
  }
};

const handleWhatsAppEvent = async (payload: Record<string, any>): Promise<EventOutcome> => {
  let handled = 0;

  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value ?? {};

      if (change.field === "messages") {
        for (const status of value.statuses ?? []) {
          if (await applyStatusUpdate(status)) handled++;
        }
        for (const message of value.messages ?? []) {
          if (await handleIncomingMessage(message)) handled++;
        }
      } else if (change.field === "message_template_status_update") {
        if (await applyTemplateStatusUpdate(value)) handled++;
      }
    }
  }

  return handled ? { status: "PROCESSED" } : { status: "IGNORED", note: "Nothing to update" };
};

export const processWebhookEvent = async (eventId: string): Promise<WebhookEventStatus> => {
  const event = await prisma.webhookEvent.findUnique({ where: { id: eventId } });
  if (!event) throw new NotFoundError("Webhook event not found");
  if (event.status === "PROCESSED" || event.status === "IGNORED") return event.status;

  await prisma.webhookEvent.update({ where: { id: event.id }, data: { attempts: { increment: 1 } } });

  try {
    const payload = event.payload as Record<string, any>;
    const outcome = event.source === "RAZORPAY" ? await handleRazorpayEvent(payload) : await handleWhatsAppEvent(payload);

    await prisma.webhookEvent.update({
      where: { id: event.id },
      data: { status: outcome.status, error: outcome.note ?? null, processedAt: new Date() },
    });
    return outcome.status;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error({ err: error, eventId: event.id, eventType: event.eventType }, "Webhook processing failed");
    await prisma.webhookEvent.update({
      where: { id: event.id },
      data: { status: "FAILED", error: message.slice(0, 1000) },
    });
    throw error;
  }
};

// Staff "Retry" button: run a failed event again now.
export const retryWebhookEvent = async (eventId: string) => {
  const event = await prisma.webhookEvent.findUnique({ where: { id: eventId } });
  if (!event) throw new NotFoundError("Webhook event not found");
  if (event.status === "PROCESSED" || event.status === "IGNORED") {
    throw new ConflictError(`This event is already ${event.status}`);
  }

  await processWebhookEvent(event.id).catch(() => undefined); // the row records the error
  return prisma.webhookEvent.findUniqueOrThrow({
    where: { id: event.id },
    select: { id: true, source: true, eventType: true, status: true, error: true, attempts: true, processedAt: true },
  });
};

export const listWebhookEvents = async (query: WebhookEventListQuery) => {
  const where: Prisma.WebhookEventWhereInput = {
    ...(query.source && { source: query.source }),
    ...(query.status && { status: query.status }),
    ...(query.eventType && { eventType: query.eventType }),
  };
  const { page, limit, skip } = getPagination(query);

  const [rows, total] = await Promise.all([
    prisma.webhookEvent.findMany({
      where,
      select: {
        id: true,
        source: true,
        eventId: true,
        eventType: true,
        status: true,
        error: true,
        attempts: true,
        processedAt: true,
        createdAt: true,
        ...(query.includePayload && { payload: true }),
      },
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
    }),
    prisma.webhookEvent.count({ where }),
  ]);

  return { items: rows, meta: getPaginationMeta(total, page, limit) };
};
