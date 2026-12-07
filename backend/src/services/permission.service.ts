import { permissionRepository } from '../repositories/permission.repository.js';

export const permissionService = {
  list(module?: string) {
    return permissionRepository.list({ module });
  },

  /** Permissions grouped by module, convenient for role-editing screens. */
  async listGrouped(module?: string) {
    const permissions = await permissionRepository.list({ module });
    const groups = new Map<string, typeof permissions>();
    for (const permission of permissions) {
      const list = groups.get(permission.module) ?? [];
      list.push(permission);
      groups.set(permission.module, list);
    }
    return [...groups.entries()].map(([name, items]) => ({ module: name, permissions: items }));
  },
};
