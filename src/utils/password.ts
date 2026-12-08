
import bcrypt from "bcryptjs";

const SALT_ROUNDS = 12;

// Hash a plain-text password
export const hashPassword = async (
  password: string
): Promise<string> => {
  return bcrypt.hash(password, SALT_ROUNDS);
};

// Compare plain-text password with stored hash
export const comparePassword = async (
  password: string,
  hashedPassword: string
): Promise<boolean> => {
  return bcrypt.compare(password, hashedPassword);
};


