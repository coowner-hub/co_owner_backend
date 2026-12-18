import { findIndustries } from "../repositories/industry.repository.js";

// Business types are now the super-admin managed industries. The response shape
// ({ value, label }) is unchanged for the existing frontend; `id` is extra.
export const getBusinessTypes = async () => {
  const industries = await findIndustries(false);

  return industries.map((industry) => ({
    value: industry.code,
    label: industry.name,
    id: industry.id,
  }));
};
