import { BusinessType } from "../../generated/prisma/client.js";

export const getBusinessTypes = async () => {
  return Object.values(BusinessType).map((type) => ({
    value: type,
    label: type
      .split("_")
      .map((word) => word.charAt(0) + word.slice(1).toLowerCase())
      .join(" "),
  }));
};