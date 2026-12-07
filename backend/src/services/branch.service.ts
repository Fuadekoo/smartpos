import { fuzzyWhere } from '../utils/fuzzySearch.js';
import type { Prisma } from '../generated/prisma/client.js';
import { branchRepository, type BranchRecord } from '../repositories/branch.repository.js';
import { userRepository } from '../repositories/user.repository.js';
import type { AuthUser, RequestContext } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import type { PaginationMeta } from '../utils/apiResponse.js';
import { assertBranchAccess, branchScope } from '../utils/branchAccess.js';
import { buildPaginationMeta, toSkipTake } from '../utils/pagination.js';
import { withTransaction } from '../utils/transaction.js';
import type {
  CreateBranchInput,
  ListBranchesQuery,
  UpdateBranchInput,
} from '../validators/branch.validator.js';
import { AUDIT_ACTIONS, auditService } from './audit.service.js';

export interface BranchDto {
  id: string;
  code: string;
  name: string;
  address: string | null;
  city: string | null;
  region: string | null;
  phone: string | null;
  email: string | null;
  tinNumber: string | null;
  isActive: boolean;
  manager: { id: string; fullName: string; email: string } | null;
  userCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export function toBranchDto(branch: BranchRecord): BranchDto {
  return {
    id: branch.id,
    code: branch.code,
    name: branch.name,
    address: branch.address,
    city: branch.city,
    region: branch.region,
    phone: branch.phone,
    email: branch.email,
    tinNumber: branch.tinNumber,
    isActive: branch.isActive,
    manager: branch.manager
      ? {
          id: branch.manager.id,
          fullName: `${branch.manager.firstName} ${branch.manager.lastName}`,
          email: branch.manager.email,
        }
      : null,
    userCount: branch._count.users,
    createdAt: branch.createdAt,
    updatedAt: branch.updatedAt,
  };
}

function snapshot(branch: BranchDto): Prisma.InputJsonValue {
  return {
    code: branch.code,
    name: branch.name,
    address: branch.address,
    city: branch.city,
    phone: branch.phone,
    tinNumber: branch.tinNumber,
    managerId: branch.manager?.id ?? null,
    isActive: branch.isActive,
  };
}

async function assertValidManager(managerId: string): Promise<void> {
  const manager = await userRepository.findPublicById(managerId);
  if (!manager?.isActive) {
    throw AppError.unprocessable('INVALID_MANAGER', 'Branch manager must be an active user');
  }
}

function pickBranchData(input: UpdateBranchInput): Prisma.BranchUncheckedUpdateInput {
  const data: Prisma.BranchUncheckedUpdateInput = {};
  if (input.code !== undefined) data.code = input.code;
  if (input.name !== undefined) data.name = input.name;
  if (input.address !== undefined) data.address = input.address;
  if (input.city !== undefined) data.city = input.city;
  if (input.region !== undefined) data.region = input.region;
  if (input.phone !== undefined) data.phone = input.phone;
  if (input.email !== undefined) data.email = input.email;
  if (input.tinNumber !== undefined) data.tinNumber = input.tinNumber;
  if (input.managerId !== undefined) data.managerId = input.managerId;
  return data;
}

async function loadAccessible(id: string, actor: AuthUser): Promise<BranchRecord> {
  const branch = await branchRepository.findById(id);
  if (!branch) throw AppError.notFound('Branch');
  assertBranchAccess(actor, id);
  return branch;
}

export const branchService = {
  async list(
    query: ListBranchesQuery,
    actor: AuthUser,
  ): Promise<{ items: BranchDto[]; pagination: PaginationMeta }> {
    const where: Prisma.BranchWhereInput = {};
    const scope = branchScope(actor);
    if (scope) where.id = scope;
    if (query.isActive !== undefined) where.isActive = query.isActive;
    if (query.search) {
      where.OR = [
        ...(await fuzzyWhere('branches', query.search)),
        { name: { contains: query.search, mode: 'insensitive' } },
        { code: { contains: query.search, mode: 'insensitive' } },
        { city: { contains: query.search, mode: 'insensitive' } },
      ];
    }
    const { items, total } = await branchRepository.list({
      where,
      orderBy: { [query.sortBy]: query.sortOrder },
      ...toSkipTake(query),
    });
    return { items: items.map(toBranchDto), pagination: buildPaginationMeta(query, total) };
  },

  async getById(id: string, actor: AuthUser): Promise<BranchDto> {
    return toBranchDto(await loadAccessible(id, actor));
  },

  async create(input: CreateBranchInput, ctx: RequestContext): Promise<BranchDto> {
    if (input.managerId) await assertValidManager(input.managerId);
    return withTransaction(async (tx) => {
      const branch = await branchRepository.create(
        {
          ...(pickBranchData(input) as Prisma.BranchUncheckedCreateInput),
          code: input.code,
          name: input.name,
        },
        tx,
      );
      if (input.managerId) await branchRepository.grantAccess(input.managerId, branch.id, tx);
      const dto = toBranchDto((await branchRepository.findById(branch.id, tx))!);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.BRANCH_CREATED,
        entityType: 'Branch',
        entityId: dto.id,
        branchId: dto.id,
        newValues: snapshot(dto),
      });
      return dto;
    });
  },

  async update(
    id: string,
    input: UpdateBranchInput,
    actor: AuthUser,
    ctx: RequestContext,
  ): Promise<BranchDto> {
    const before = toBranchDto(await loadAccessible(id, actor));
    if (input.managerId) await assertValidManager(input.managerId);
    return withTransaction(async (tx) => {
      await branchRepository.update(id, pickBranchData(input), tx);
      if (input.managerId) await branchRepository.grantAccess(input.managerId, id, tx);
      const after = toBranchDto((await branchRepository.findById(id, tx))!);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.BRANCH_UPDATED,
        entityType: 'Branch',
        entityId: id,
        branchId: id,
        oldValues: snapshot(before),
        newValues: snapshot(after),
      });
      return after;
    });
  },

  /**
   * Branches are never deleted (they own stock and financial history);
   * they are deactivated instead.
   */
  async setActive(
    id: string,
    isActive: boolean,
    actor: AuthUser,
    ctx: RequestContext,
  ): Promise<BranchDto> {
    const branch = await loadAccessible(id, actor);
    if (branch.isActive === isActive) return toBranchDto(branch);
    if (!isActive) {
      if ((await branchRepository.countActive()) <= 1) {
        throw AppError.unprocessable(
          'LAST_ACTIVE_BRANCH',
          'At least one branch must remain active',
        );
      }
      if ((await branchRepository.countOpenShifts(id)) > 0) {
        throw AppError.unprocessable(
          'OPEN_SHIFTS',
          'Close all open cash shifts in this branch first',
        );
      }
    }
    return withTransaction(async (tx) => {
      const updated = await branchRepository.update(id, { isActive }, tx);
      await auditService.record(tx, ctx, {
        action: isActive ? AUDIT_ACTIONS.BRANCH_ACTIVATED : AUDIT_ACTIONS.BRANCH_DEACTIVATED,
        entityType: 'Branch',
        entityId: id,
        branchId: id,
      });
      return toBranchDto(updated);
    });
  },
};
