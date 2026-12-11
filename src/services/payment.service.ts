
import {
  findPendingPayments,
  verifyPayment as verifyPaymentRepository,
  rejectPayment as rejectPaymentRepository,
} from "../repositories/payment.repository.js";


export const getPendingPayments = async () => {
  const payments = await findPendingPayments();

  return {
    payments,
    total: payments.length,
  };
};


export const verifyPayment = async (
  paymentId: string,
  superAdminId: string,
  verificationNotes?: string
) => {
  return verifyPaymentRepository(
    paymentId,
    superAdminId,
    verificationNotes
  );
};

export const rejectPayment = async (
  paymentId: string,
  superAdminId: string,
  verificationNotes: string
) => {
  return rejectPaymentRepository(
    paymentId,
    superAdminId,
    verificationNotes
  );
};
