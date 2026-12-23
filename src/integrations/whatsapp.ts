import { createHmac, timingSafeEqual } from "node:crypto";

import envConfig from "../config/env.config.js";
import logger from "../config/logger.js";
import ApiError from "../utils/errors/api-error.js";
import HttpStatus from "../constants/http-status.js";

// Thin client for the WhatsApp Business Cloud API (Meta Graph API):
// send template messages and manage message templates.

export const whatsappConfigured = () =>
  Boolean(envConfig.WHATSAPP_ACCESS_TOKEN && envConfig.WHATSAPP_PHONE_NUMBER_ID);

export const whatsappTemplatesConfigured = () =>
  Boolean(envConfig.WHATSAPP_ACCESS_TOKEN && envConfig.WHATSAPP_BUSINESS_ACCOUNT_ID);

const notConfigured = (what: string) =>
  new ApiError({ statusCode: HttpStatus.SERVICE_UNAVAILABLE, message: `WhatsApp is not configured. Set ${what}` });

export class WhatsAppApiError extends Error {
  constructor(
    message: string,
    public code: string | null,
    public status: number
  ) {
    super(message);
  }
}

const call = async <T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> => {
  let response: Response;

  try {
    response = await fetch(`${envConfig.WHATSAPP_API_URL}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${envConfig.WHATSAPP_ACCESS_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    logger.error({ err: error, path }, "WhatsApp request failed");
    throw new WhatsAppApiError("Could not reach the WhatsApp API", null, 0);
  }

  const data = (await response.json().catch(() => ({}))) as T & {
    error?: { message?: string; code?: number; error_user_msg?: string };
  };

  if (!response.ok) {
    const message = data.error?.error_user_msg ?? data.error?.message ?? `HTTP ${response.status}`;
    throw new WhatsAppApiError(message, data.error?.code != null ? String(data.error.code) : null, response.status);
  }

  return data;
};

// Turn an API failure into a 502 for staff-facing endpoints.
export const asBadGateway = (error: unknown): never => {
  if (error instanceof WhatsAppApiError) {
    throw new ApiError({ statusCode: HttpStatus.BAD_GATEWAY, message: `WhatsApp: ${error.message}` });
  }
  throw error;
};

// ---- Messages ----

export const sendTemplateMessage = async (input: {
  to: string; // digits with country code
  templateName: string;
  language: string;
  bodyParams: string[];
  headerParams?: string[];
}) => {
  if (!whatsappConfigured()) throw notConfigured("WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID");

  const components: unknown[] = [];
  if (input.headerParams?.length) {
    components.push({ type: "header", parameters: input.headerParams.map((text) => ({ type: "text", text })) });
  }
  if (input.bodyParams.length) {
    components.push({ type: "body", parameters: input.bodyParams.map((text) => ({ type: "text", text })) });
  }

  const data = await call<{ messages?: { id: string }[] }>(
    "POST",
    `/${envConfig.WHATSAPP_PHONE_NUMBER_ID}/messages`,
    {
      messaging_product: "whatsapp",
      to: input.to,
      type: "template",
      template: { name: input.templateName, language: { code: input.language }, components },
    }
  );

  const id = data.messages?.[0]?.id;
  if (!id) throw new WhatsAppApiError("No message id in the WhatsApp response", null, 200);
  return id;
};

// ---- Templates ----

export interface MetaTemplate {
  id: string;
  name: string;
  language: string;
  status: string; // APPROVED | PENDING | REJECTED | PAUSED | DISABLED ...
  category: string;
  rejected_reason?: string;
}

export const submitTemplate = async (input: {
  name: string;
  language: string;
  category: string;
  headerText?: string | null;
  bodyText: string;
  footerText?: string | null;
  exampleValues: string[];
}) => {
  if (!whatsappTemplatesConfigured()) throw notConfigured("WHATSAPP_ACCESS_TOKEN and WHATSAPP_BUSINESS_ACCOUNT_ID");

  const components: unknown[] = [];
  if (input.headerText) components.push({ type: "HEADER", format: "TEXT", text: input.headerText });
  components.push({
    type: "BODY",
    text: input.bodyText,
    ...(input.exampleValues.length && { example: { body_text: [input.exampleValues] } }),
  });
  if (input.footerText) components.push({ type: "FOOTER", text: input.footerText });

  return call<{ id: string; status: string; category: string }>(
    "POST",
    `/${envConfig.WHATSAPP_BUSINESS_ACCOUNT_ID}/message_templates`,
    { name: input.name, language: input.language, category: input.category, components }
  );
};

export const listMetaTemplates = async () => {
  if (!whatsappTemplatesConfigured()) throw notConfigured("WHATSAPP_ACCESS_TOKEN and WHATSAPP_BUSINESS_ACCOUNT_ID");

  const templates: MetaTemplate[] = [];
  let path: string | null =
    `/${envConfig.WHATSAPP_BUSINESS_ACCOUNT_ID}/message_templates?fields=id,name,language,status,category,rejected_reason&limit=100`;

  // Follow paging, at most 10 pages.
  for (let page = 0; path && page < 10; page++) {
    const data: { data?: MetaTemplate[]; paging?: { next?: string } } = await call("GET", path);
    templates.push(...(data.data ?? []));
    const next = data.paging?.next;
    path = next ? next.slice(next.indexOf("/", next.indexOf("//") + 2)).replace(/^\/v[\d.]+/, "") : null;
  }

  return templates;
};

export const deleteMetaTemplate = async (name: string) => {
  if (!whatsappTemplatesConfigured()) throw notConfigured("WHATSAPP_ACCESS_TOKEN and WHATSAPP_BUSINESS_ACCOUNT_ID");

  return call<{ success: boolean }>(
    "DELETE",
    `/${envConfig.WHATSAPP_BUSINESS_ACCOUNT_ID}/message_templates?name=${encodeURIComponent(name)}`
  );
};

// ---- Webhooks ----

// Meta signs the raw body with the app secret: "sha256=<hex>".
export const verifyWhatsAppSignature = (rawBody: Buffer, header: string | undefined): boolean => {
  if (!envConfig.WHATSAPP_APP_SECRET || !header?.startsWith("sha256=")) return false;

  const expected = createHmac("sha256", envConfig.WHATSAPP_APP_SECRET).update(rawBody).digest("hex");
  const given = Buffer.from(header.slice(7), "utf8");
  const wanted = Buffer.from(expected, "utf8");

  return given.length === wanted.length && timingSafeEqual(given, wanted);
};

// A number in the form WhatsApp expects: digits with country code, no "+".
export const toWhatsAppNumber = (phone: string | null | undefined, defaultCountryCode: string) => {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "").replace(/^0+/, "");
  if (digits.length === 10) return `${defaultCountryCode}${digits}`;
  if (digits.length >= 11 && digits.length <= 15) return digits;
  return null;
};
