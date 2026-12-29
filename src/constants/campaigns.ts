// Tenant WhatsApp marketing campaigns: labels, rules and thresholds shared by
// the tenant APIs, the super-admin review / health APIs and the sender.

export const CAMPAIGN_PURPOSE = "CAMPAIGN"; // MessageLog.purpose for campaign messages

export const AUDIENCE_LABELS = {
  ALL_OPTED_IN: "All opted-in customers",
  INACTIVE: "Inactive {days} days",
  BIRTHDAYS_THIS_WEEK: "Birthdays this week",
  FREQUENT: "Visited {visits}+ times",
  NEW_CUSTOMERS: "New in the last {days} days",
} as const;

// Reasons offered in the reject dropdown. OTHER needs a note.
export const CAMPAIGN_REJECT_REASONS = {
  MISSING_OPT_OUT: "Missing opt-out line",
  MISLEADING_OFFER: "Misleading or unclear offer",
  INAPPROPRIATE_CONTENT: "Inappropriate content",
  AUDIENCE_TOO_BROAD: "Audience too broad or not opted in",
  TOO_FREQUENT: "Too many campaigns in a short time",
  TEMPLATE_REJECTED: "WhatsApp rejected the message template",
  LOW_QUALITY: "Tenant's message quality is too low",
  OTHER: "Other (see note)",
} as const;
export type CampaignRejectReason = keyof typeof CAMPAIGN_REJECT_REASONS;
export const CAMPAIGN_REJECT_REASON_KEYS = Object.keys(CAMPAIGN_REJECT_REASONS) as [
  CampaignRejectReason,
  ...CampaignRejectReason[],
];

export const CHECK_LABELS = {
  OPTED_IN: "Customers have opted in",
  OPT_OUT_LINE: "Opt-out line included",
  TEMPLATE_APPROVED: "Template approved by WhatsApp",
  DAILY_LIMIT: "Within daily limit",
  TENANT_QUALITY: "Tenant quality",
  MARKETING_ACTIVE: "Tenant marketing not paused",
} as const;
export type CampaignCheckKey = keyof typeof CHECK_LABELS;

export interface CampaignCheck {
  key: CampaignCheckKey;
  label: string;
  passed: boolean;
  detail?: string | null;
}

// An opt-out line is any text with the word STOP (e.g. "Reply STOP to opt out").
export const OPT_OUT_PATTERN = /\bstop\b/i;
export const DEFAULT_CAMPAIGN_FOOTER = "Reply STOP to opt out";
export const STOP_WORDS = ["STOP", "UNSUBSCRIBE", "STOP ALL", "OPT OUT", "OPTOUT"];

// Tenant quality (GREEN / MEDIUM / LOW), from failed and opted-out shares of
// the tenant's messages in the period.
export const QUALITY_THRESHOLDS = {
  lowFailurePercent: 15,
  lowOptOutPercent: 1.5,
  mediumFailurePercent: 5,
  mediumOptOutPercent: 0.5,
} as const;
export type TenantQuality = "GREEN" | "MEDIUM" | "LOW";

// How often the sender looks for campaigns that are due, and how long a
// tenant has to send a scheduled campaign after it was paid.
export const CAMPAIGN_SENDER_INTERVAL_MS = 60 * 1000;
export const CAMPAIGN_MIN_LEAD_MINUTES = 10; // sendAt must be at least this far ahead when submitted
export const CAMPAIGN_PAYMENT_LINK_DAYS = 7;

// Meta error codes -> the reasons on the health page.
export const FAILURE_REASONS = {
  NOT_ON_WHATSAPP: "Number not on WhatsApp",
  OPTED_OUT: "Customer opted out",
  TEMPLATE_PROBLEM: "Template problem",
  RATE_LIMITED: "Sending limit reached",
  OTHER: "Other",
} as const;
export type FailureReason = keyof typeof FAILURE_REASONS;

export const failureReasonFor = (code: string | null | undefined): FailureReason => {
  const n = Number(code);
  if (!code || Number.isNaN(n)) return "OTHER";
  if (n === 131026 || n === 131021 || n === 1013) return "NOT_ON_WHATSAPP"; // undeliverable / not a WhatsApp user
  if (n === 131050 || n === 131047) return "OPTED_OUT"; // stopped marketing / re-engagement window
  if ((n >= 132000 && n <= 132016) || n === 132068 || n === 132069) return "TEMPLATE_PROBLEM";
  if (n === 130429 || n === 131048 || n === 131056 || n === 80007) return "RATE_LIMITED";
  return "OTHER";
};
