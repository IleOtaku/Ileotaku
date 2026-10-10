/** Administrator rank and verification badges are independent concepts.
 * The original untyped admin account is immutable. An account carrying the
 * Founder badge is not automatically the primary admin and still occupies an
 * appointed super-admin seat when promoted from a sub-admin.
 */
export interface AppointmentAccount {
  isAdmin?: unknown;
  adminType?: unknown;
  isFounder?: unknown;
}

export function isPrimaryAdministrator(account: AppointmentAccount): boolean {
  return account.isAdmin === true && account.adminType === undefined;
}

export function isAppointableSubAdmin(account: AppointmentAccount): boolean {
  return account.isAdmin === true && account.adminType === "sub";
}

export function isAppointedSuperAdmin(account: AppointmentAccount): boolean {
  return account.isAdmin === true && account.adminType === "super";
}

export function canManageSuperAppointments(account: AppointmentAccount): boolean {
  return isPrimaryAdministrator(account) ||
    (account.isAdmin === true && account.isFounder === true && account.adminType === "super");
}
