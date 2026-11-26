export type Role = 'candidate' | 'employee' | 'panel' | 'hr_recruiter' | 'hr_admin' | 'sys_admin';

export const STAFF_ROLES: readonly Role[] = ['panel', 'hr_recruiter', 'hr_admin', 'sys_admin'];

export const isStaff = (r: Role): boolean => STAFF_ROLES.includes(r);
