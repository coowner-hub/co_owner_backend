// System WhatsApp messages. A template is linked to a purpose with
// MessageTemplate.purpose; its body must use exactly these variables, in order,
// as {{1}}, {{2}} ... The template must be APPROVED by Meta before it is used.
export const MESSAGE_PURPOSES = {
  BILLING_DUE_SOON: {
    label: "Renewal due soon",
    variables: ["Owner name", "Branch name", "Plan name", "Period end date", "Amount to renew"],
  },
  BILLING_TRIAL_ENDING: {
    label: "Free trial ending",
    variables: ["Owner name", "Branch name", "Plan name", "Trial end date"],
  },
  BILLING_PAST_DUE: {
    label: "Payment overdue (grace period)",
    variables: ["Owner name", "Branch name", "Plan name", "Grace end date", "Amount to renew"],
  },
  BILLING_EXPIRED: {
    label: "Branch inactive, renew to continue",
    variables: ["Owner name", "Branch name", "Plan name", "Amount to renew"],
  },
  ONBOARDING_NUDGE: {
    label: "Onboarding nudge",
    variables: ["Owner name", "Business name", "Next step"],
  },
  TICKET_REPLY: {
    label: "Support ticket reply",
    variables: ["Requester name", "Ticket number", "Ticket subject"],
  },
} as const;

export type MessagePurpose = keyof typeof MESSAGE_PURPOSES;

export const MESSAGE_PURPOSE_KEYS = Object.keys(MESSAGE_PURPOSES) as [MessagePurpose, ...MessagePurpose[]];

// Billing reminder kind -> WhatsApp purpose.
export const REMINDER_PURPOSE = {
  DUE_SOON: "BILLING_DUE_SOON",
  TRIAL_ENDING: "BILLING_TRIAL_ENDING",
  PAST_DUE: "BILLING_PAST_DUE",
  EXPIRED: "BILLING_EXPIRED",
} as const satisfies Record<string, MessagePurpose>;

// Number of {{n}} placeholders in a template text, or null if they are not
// numbered 1..n without gaps.
export const countPlaceholders = (text: string): number | null => {
  const numbers = [...text.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((match) => Number(match[1]));
  if (numbers.length === 0) return 0;

  const unique = [...new Set(numbers)].sort((a, b) => a - b);
  return unique.every((value, index) => value === index + 1) ? unique.length : null;
};
