import { createHmac, timingSafeEqual } from "node:crypto";

import envConfig from "../config/env.config.js";
import logger from "../config/logger.js";
import ApiError from "../utils/errors/api-error.js";
import HttpStatus from "../constants/http-status.js";

// Thin client for the Razorpay REST API (payment links, plans, subscriptions).
// Amounts are in paise. Keys come from RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET.

export const razorpayConfigured = () => Boolean(envConfig.RAZORPAY_KEY_ID && envConfig.RAZORPAY_KEY_SECRET);

export const assertRazorpayConfigured = () => {
  if (!razorpayConfigured()) {
    throw new ApiError({
      statusCode: HttpStatus.SERVICE_UNAVAILABLE,
      message: "Razorpay is not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET",
    });
  }
};

const call = async <T>(method: "GET" | "POST" | "PATCH", path: string, body?: unknown): Promise<T> => {
  assertRazorpayConfigured();

  const auth = Buffer.from(`${envConfig.RAZORPAY_KEY_ID}:${envConfig.RAZORPAY_KEY_SECRET}`).toString("base64");
  let response: Response;

  try {
    response = await fetch(`${envConfig.RAZORPAY_API_URL}${path}`, {
      method,
      headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    logger.error({ err: error, path }, "Razorpay request failed");
    throw new ApiError({ statusCode: HttpStatus.BAD_GATEWAY, message: "Could not reach Razorpay. Try again" });
  }

  const data = (await response.json().catch(() => ({}))) as T & { error?: { description?: string } };

  if (!response.ok) {
    const description = data.error?.description ?? `HTTP ${response.status}`;
    logger.warn({ path, status: response.status, description }, "Razorpay rejected a request");
    throw new ApiError({ statusCode: HttpStatus.BAD_GATEWAY, message: `Razorpay: ${description}` });
  }

  return data;
};

export const toPaise = (amount: { toNumber(): number } | number) =>
  Math.round((typeof amount === "number" ? amount : amount.toNumber()) * 100);

export const unixSeconds = (date: Date) => Math.floor(date.getTime() / 1000);

// ---- Payment links ----

export interface RazorpayPaymentLink {
  id: string; // plink_...
  short_url: string;
  status: string; // created | partially_paid | paid | expired | cancelled
  amount: number;
  reference_id?: string;
  expire_by?: number;
}

export const createPaymentLink = (input: {
  amount: number; // paise
  currency: string;
  description: string;
  referenceId: string;
  customer: { name: string; email: string; contact?: string | null };
  notify: boolean;
  expireBy: Date;
  notes: Record<string, string>;
}) =>
  call<RazorpayPaymentLink>("POST", "/payment_links", {
    amount: input.amount,
    currency: input.currency,
    accept_partial: false,
    description: input.description.slice(0, 2048),
    reference_id: input.referenceId,
    expire_by: unixSeconds(input.expireBy),
    customer: {
      name: input.customer.name,
      email: input.customer.email,
      ...(input.customer.contact && { contact: input.customer.contact }),
    },
    notify: { email: input.notify, sms: input.notify && Boolean(input.customer.contact) },
    reminder_enable: input.notify,
    notes: input.notes,
  });

export const cancelPaymentLink = (id: string) =>
  call<RazorpayPaymentLink>("POST", `/payment_links/${encodeURIComponent(id)}/cancel`);

// ---- Plans and subscriptions (autopay) ----

export interface RazorpayPlan {
  id: string; // plan_...
}

export const createPlan = (input: {
  period: "monthly" | "yearly";
  name: string;
  amount: number; // paise
  currency: string;
  notes: Record<string, string>;
}) =>
  call<RazorpayPlan>("POST", "/plans", {
    period: input.period,
    interval: 1,
    item: { name: input.name.slice(0, 100), amount: input.amount, currency: input.currency },
    notes: input.notes,
  });

export interface RazorpaySubscription {
  id: string; // sub_...
  status: string; // created | authenticated | active | pending | halted | cancelled | completed | expired
  short_url?: string;
  paid_count?: number;
  charge_at?: number | null;
  current_end?: number | null;
}

export const createSubscription = (input: {
  planId: string;
  totalCount: number;
  startAt: Date | null; // null = first charge when the mandate is authorised
  expireBy: Date; // the link stops working after this
  notes: Record<string, string>;
  customer: { email: string; contact?: string | null };
}) =>
  call<RazorpaySubscription>("POST", "/subscriptions", {
    plan_id: input.planId,
    total_count: input.totalCount,
    quantity: 1,
    customer_notify: 1,
    ...(input.startAt && { start_at: unixSeconds(input.startAt) }),
    expire_by: unixSeconds(input.expireBy),
    notes: input.notes,
    notify_info: {
      notify_email: input.customer.email,
      ...(input.customer.contact && { notify_phone: input.customer.contact }),
    },
  });

export const cancelGatewaySubscription = (id: string) =>
  call<RazorpaySubscription>("POST", `/subscriptions/${encodeURIComponent(id)}/cancel`, {
    cancel_at_cycle_end: 0,
  });

// ---- Webhooks ----

// Razorpay signs the raw request body with the webhook secret (HMAC-SHA256, hex).
export const verifyRazorpaySignature = (rawBody: Buffer, signature: string | undefined): boolean => {
  if (!envConfig.RAZORPAY_WEBHOOK_SECRET || !signature) return false;

  const expected = createHmac("sha256", envConfig.RAZORPAY_WEBHOOK_SECRET).update(rawBody).digest("hex");
  const given = Buffer.from(signature, "utf8");
  const wanted = Buffer.from(expected, "utf8");

  return given.length === wanted.length && timingSafeEqual(given, wanted);
};

// A phone number in the form Razorpay expects (+91XXXXXXXXXX), or null.
export const razorpayContact = (phone: string | null | undefined) => {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length >= 11 && digits.length <= 15) return `+${digits}`;
  return null;
};
