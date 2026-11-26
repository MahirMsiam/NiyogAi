export { createIdentity, type Identity } from './application/identity';
export { normaliseEmail, requireRole, requireStaff, requireUser } from './application/policies';
export type { SessionUser } from './application/session';
export { STAFF_ROLES, isStaff, type Role } from './domain/roles';
