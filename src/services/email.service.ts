import transporter from "../config/mail.config.js";
import envConfig from "../config/env.config.js";
import type { SendPasswordResetEmailInput } from "../types/auth.types.js";



export const sendPasswordResetEmail = async ({
  email,
  name,
  resetToken,
}: SendPasswordResetEmailInput): Promise<void> => {
  const resetUrl = new URL(
    "/auth/reset-password",
    envConfig.NODE_ENV !== "production" ? envConfig.CLIENT_URL : envConfig.PRODUCTION_CLIENT_URL
  );

  resetUrl.searchParams.set("token", resetToken);

  await transporter.sendMail({
    from: envConfig.MAIL_FROM,
    to: email,
    subject: "CO OWNER - Reset Your Password",
    text: `
Hello ${name},

We received a request to reset your CO OWNER account password.

Use the following link to reset your password:

${resetUrl.toString()}

This link expires in 15 minutes and can only be used once.

If you did not request this, you can ignore this email.

CO OWNER Team
    `,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto;">
        <h2>CO OWNER</h2>
        <h3>Password Reset Request</h3>

        <p>Hello ${name},</p>

        <p>
          We received a request to reset your account password.
          Click the button below to create a new password.
        </p>

        <a
          href="${resetUrl.toString()}"
          style="
            display: inline-block;
            padding: 12px 24px;
            background: #171717;
            color: white;
            text-decoration: none;
            border-radius: 6px;
          "
        >
          Reset Password
        </a>

        <p>This link expires in 15 minutes and can only be used once.</p>

        <p>If you did not request this, you can safely ignore this email.</p>

        <p>CO OWNER Team</p>
      </div>
    `,
  });
};

// ---- Billing ----

export interface BillingEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export const sendBillingEmail = async ({ to, subject, text, html }: BillingEmail): Promise<void> => {
  await transporter.sendMail({ from: envConfig.MAIL_FROM, to, subject, text, html });
};
