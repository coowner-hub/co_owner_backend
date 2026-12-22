import PDFDocument from "pdfkit";

import type { InvoiceRecord } from "../repositories/invoice.repository.js";
import { formatIstDate } from "../utils/billing-tax.js";

// Renders an invoice as an A4 PDF. Uses the built-in Helvetica font, which has
// no rupee sign, so amounts are written as "INR 1,234.00".

interface Party {
  legalName?: string | null;
  businessName?: string | null;
  name?: string | null;
  gstin?: string | null;
  pan?: string | null;
  address?: string | null;
  state?: string | null;
  email?: string | null;
  phone?: string | null;
  branchName?: string | null;
  branchCode?: string | null;
  footer?: string | null;
}

interface Line {
  description: string;
  sacCode?: string | null;
  periodStart?: string;
  periodEnd?: string;
  amount: string;
}

const formatMoney = (currency: string, value: { toString(): string } | string | number) =>
  `${currency} ${Number(value.toString()).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const methodLabel = (method: string) =>
  method === "UPI" ? "UPI" : method.replace(/_/g, " ").toLowerCase();

export const renderInvoicePdf = (invoice: InvoiceRecord): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50, info: { Title: `Invoice ${invoice.invoiceNumber}` } });
    const chunks: Buffer[] = [];

    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const seller = invoice.seller as Party;
    const buyer = invoice.buyer as Party;
    const lines = invoice.lines as unknown as Line[];
    const money = (value: { toString(): string }) => formatMoney(invoice.currency, value);
    const left = 50;
    const right = doc.page.width - 50;
    const width = right - left;

    // Header
    const hasTax = invoice.taxType !== null;
    doc.font("Helvetica-Bold").fontSize(20).text(hasTax ? "TAX INVOICE" : "INVOICE", left, 50);
    doc.font("Helvetica").fontSize(10);
    doc.text(`Invoice no: ${invoice.invoiceNumber}`, left, 50, { width, align: "right" });
    doc.text(`Date: ${formatIstDate(invoice.issuedAt)}`, { width, align: "right" });
    if (invoice.payment.status === "REFUNDED") doc.text("Status: REFUNDED", { width, align: "right" });

    // Parties
    const partyTop = 110;
    const column = width / 2 - 10;
    const party = (title: string, p: Party, x: number) => {
      doc.font("Helvetica-Bold").fontSize(10).text(title, x, partyTop, { width: column });
      doc.font("Helvetica").fontSize(9);
      const rows = [
        p.legalName ?? p.businessName ?? "-",
        p.businessName && p.name && p.name !== p.businessName ? `Attn: ${p.name}` : null,
        p.branchName ? `Branch: ${p.branchName}${p.branchCode ? ` (${p.branchCode})` : ""}` : null,
        p.address,
        p.state ? `State: ${p.state}` : null,
        p.gstin ? `GSTIN: ${p.gstin}` : null,
        p.pan ? `PAN: ${p.pan}` : null,
        p.email,
        p.phone,
      ].filter((row): row is string => Boolean(row));
      for (const row of rows) doc.text(row, x, undefined, { width: column });
      return doc.y;
    };
    const sellerBottom = party("From", seller, left);
    const buyerBottom = party("Bill to", buyer, left + width / 2 + 10);

    // Line items
    let y = Math.max(sellerBottom, buyerBottom) + 25;
    const cols = { description: left, sac: left + 280, amount: left + 360 };
    doc.font("Helvetica-Bold").fontSize(9);
    doc.text("Description", cols.description, y);
    doc.text("SAC", cols.sac, y);
    doc.text("Amount", cols.amount, y, { width: right - cols.amount, align: "right" });
    y += 14;
    doc.moveTo(left, y).lineTo(right, y).stroke();
    y += 6;

    doc.font("Helvetica").fontSize(9);
    for (const line of lines) {
      const period =
        line.periodStart && line.periodEnd
          ? `Period: ${formatIstDate(new Date(line.periodStart))} to ${formatIstDate(new Date(line.periodEnd))}`
          : null;
      doc.text(line.description, cols.description, y, { width: 270 });
      if (period) doc.fillColor("#555555").text(period, { width: 270 }).fillColor("black");
      const bottom = doc.y;
      doc.text(line.sacCode ?? "-", cols.sac, y);
      doc.text(money(line.amount), cols.amount, y, { width: right - cols.amount, align: "right" });
      y = bottom + 8;
    }
    doc.moveTo(left, y).lineTo(right, y).stroke();
    y += 8;

    // Totals
    const totalRow = (label: string, value: string, bold = false) => {
      doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(bold ? 11 : 9);
      doc.text(label, left + 250, y, { width: 150 });
      doc.text(value, cols.amount, y, { width: right - cols.amount, align: "right" });
      y += bold ? 18 : 14;
    };
    totalRow("Subtotal", money(invoice.subtotal));
    if (Number(invoice.credit) > 0) totalRow("Less: unused-period credit", `- ${money(invoice.credit)}`);
    totalRow("Taxable value", money(invoice.taxableAmount));
    const rate = Number(invoice.taxRate);
    if (invoice.taxType === "CGST_SGST") {
      totalRow(`CGST @ ${rate / 2}%`, money(invoice.cgst));
      totalRow(`SGST @ ${rate / 2}%`, money(invoice.sgst));
    } else if (invoice.taxType === "IGST") {
      totalRow(`IGST @ ${rate}%`, money(invoice.igst));
    }
    doc.moveTo(left + 250, y).lineTo(right, y).stroke();
    y += 6;
    totalRow("Total", money(invoice.total), true);

    // Payment
    y += 10;
    doc.font("Helvetica").fontSize(9);
    const paidOn = invoice.payment.paidAt ? ` on ${formatIstDate(invoice.payment.paidAt)}` : "";
    doc.text(
      `Paid by ${methodLabel(invoice.payment.method)}${paidOn}` +
        (invoice.payment.referenceNo ? ` (ref ${invoice.payment.referenceNo})` : ""),
      left,
      y,
      { width }
    );
    if (Number(invoice.payment.refundedAmount) > 0) {
      doc.text(`Refunded: ${money(invoice.payment.refundedAmount)}`, { width });
    }
    if (!hasTax) doc.moveDown(0.5).text("GST not charged on this invoice.", { width });

    if (seller.footer) {
      doc.moveDown(1.5).fillColor("#555555").text(seller.footer, { width }).fillColor("black");
    }
    doc.moveDown(1.5).fontSize(8).fillColor("#777777").text("This is a computer-generated invoice.", { width });

    doc.end();
  });
