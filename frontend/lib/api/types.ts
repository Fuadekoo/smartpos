/** Shapes shared with the backend API (`/api/v1`). Money and quantities are decimal strings. */

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export interface SuccessEnvelope<T> {
  success: true;
  message: string;
  data: T;
  meta?: { pagination?: PaginationMeta } & Record<string, unknown>;
}

export interface ErrorEnvelope {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId?: string;
  };
}

export interface Paginated<T> {
  items: T[];
  pagination: PaginationMeta;
}

export interface BranchRef {
  id: string;
  code: string;
  name: string;
}

export interface Profile {
  id: string;
  firstName: string;
  lastName: string;
  fullName: string;
  email: string;
  username: string | null;
  phone: string | null;
  isActive: boolean;
  hasAllBranchAccess: boolean;
  defaultBranchId: string | null;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  role: { id: string; name: string; displayName: string };
  branches: BranchRef[];
  permissions: string[];
}

export interface TokenResponse {
  accessToken: string;
  accessTokenExpiresIn: number;
  tokenType: "Bearer";
}

export interface LoginResponse extends TokenResponse {
  user: Profile;
}
