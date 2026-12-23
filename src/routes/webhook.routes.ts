import express, { Router, type Request, type Response } from "express";

import envConfig from "../config/env.config.js";
import logger from "../config/logger.js";
import HttpStatus from "../constants/http-status.js";
import { verifyRazorpaySignature } from "../integrations/razorpay.js";
import { verifyWhatsAppSignature } from "../integrations/whatsapp.js";
import { ingestWebhook } from "../services/webhook.service.js";
import asyncHandler from "../utils/async-handler.js";

// Public endpoints called by Razorpay and Meta. They need the raw body to
// check the signature, so this router is mounted before express.json().
// Answer fast (the providers retry on slow or failed answers); the work
// happens in the background.

const webhookRouter = Router();

webhookRouter.use(express.raw({ type: "*/*", limit: "1mb" }));

const rawBody = (req: Request) => (Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));

const parse = (body: Buffer): Record<string, any> | null => {
  try {
    const value = JSON.parse(body.toString("utf8"));
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
};

const reject = (res: Response, status: number, message: string) =>
  res.status(status).json({ success: false, message });

// ---- Razorpay ----

webhookRouter.post(
  "/razorpay",
  asyncHandler(async (req, res) => {
    if (!envConfig.RAZORPAY_WEBHOOK_SECRET) {
      return void reject(res, HttpStatus.SERVICE_UNAVAILABLE, "Razorpay webhooks are not configured");
    }

    const body = rawBody(req);
    if (!verifyRazorpaySignature(body, req.get("x-razorpay-signature"))) {
      logger.warn({ ip: req.ip }, "Razorpay webhook with a bad signature");
      return void reject(res, HttpStatus.UNAUTHORIZED, "Invalid signature");
    }

    const payload = parse(body);
    if (!payload) return void reject(res, HttpStatus.BAD_REQUEST, "Invalid JSON");

    const result = await ingestWebhook({
      source: "RAZORPAY",
      eventId: req.get("x-razorpay-event-id") ?? null,
      eventType: String(payload.event ?? "unknown"),
      payload,
    });

    res.status(HttpStatus.OK).json({ success: true, duplicate: result.duplicate });
  })
);

// ---- WhatsApp (Meta) ----

// Meta checks the callback URL once, when the webhook is set up.
webhookRouter.get("/whatsapp", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (mode === "subscribe" && envConfig.WHATSAPP_VERIFY_TOKEN && token === envConfig.WHATSAPP_VERIFY_TOKEN) {
    res.status(HttpStatus.OK).type("text/plain").send(String(challenge ?? ""));
    return;
  }

  reject(res, HttpStatus.FORBIDDEN, "Verification failed");
});

webhookRouter.post(
  "/whatsapp",
  asyncHandler(async (req, res) => {
    if (!envConfig.WHATSAPP_APP_SECRET) {
      return void reject(res, HttpStatus.SERVICE_UNAVAILABLE, "WhatsApp webhooks are not configured");
    }

    const body = rawBody(req);
    if (!verifyWhatsAppSignature(body, req.get("x-hub-signature-256"))) {
      logger.warn({ ip: req.ip }, "WhatsApp webhook with a bad signature");
      return void reject(res, HttpStatus.UNAUTHORIZED, "Invalid signature");
    }

    const payload = parse(body);
    if (!payload) return void reject(res, HttpStatus.BAD_REQUEST, "Invalid JSON");

    const field = payload.entry?.[0]?.changes?.[0]?.field;
    await ingestWebhook({ source: "WHATSAPP", eventId: null, eventType: String(field ?? "unknown"), payload });

    res.status(HttpStatus.OK).json({ success: true });
  })
);

export default webhookRouter;
