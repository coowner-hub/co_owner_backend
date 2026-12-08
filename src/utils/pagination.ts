
export interface PaginationOptions {
  page?: number;
  limit?: number;
}

export interface PaginationResult {
  page: number;
  limit: number;
  skip: number;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  totalRecords: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;

// Calculate pagination values for database queries
export const getPagination = ({
  page = DEFAULT_PAGE,
  limit = DEFAULT_LIMIT,
}: PaginationOptions = {}): PaginationResult => {
  const currentPage = Math.max(1, Math.floor(Number(page) || DEFAULT_PAGE));

  const currentLimit = Math.min(
    MAX_LIMIT,
    Math.max(1, Math.floor(Number(limit) || DEFAULT_LIMIT))
  );

  const skip = (currentPage - 1) * currentLimit;

  return {
    page: currentPage,
    limit: currentLimit,
    skip,
  };
};

// Generate pagination metadata for API responses
export const getPaginationMeta = (
  totalRecords: number,
  page: number,
  limit: number
): PaginationMeta => {
  const totalPages = Math.ceil(totalRecords / limit);

  return {
    page,
    limit,
    totalRecords,
    totalPages,
    hasNextPage: page < totalPages,
    hasPreviousPage: page > 1 && totalPages > 0,
  };
};
