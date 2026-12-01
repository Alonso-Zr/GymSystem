import { ROLES } from '../middleware/auth.middleware.js';

// Can the actor touch this user at all?
export const canManageUser = (actor, target) => {
  if (actor.id === target.id) return true; // yourself
  if (actor.role === ROLES.MANAGER) return true; // manager: anyone
  if (actor.role === ROLES.RECEPTIONIST) return target.role === ROLES.CLIENT; // receptionist: clients only
  return false;
};

// Which fields can the actor change on this user?
export const editableFields = (actor, target) => {
  const isSelf = actor.id === target.id;

  if (target.role === ROLES.CLIENT && !isSelf) {
    // Only the client themselves can edit their personal info;
    // managers may still suspend/reactivate an account via is_active.
    return actor.role === ROLES.MANAGER ? ['is_active'] : [];
  }

  const fields = ['first_name', 'last_name', 'phone', 'date_of_birth'];

  if (actor.role === ROLES.MANAGER) {
    fields.push('tipo_documento', 'numero_documento');
    if (target.role === ROLES.TRAINER) fields.push('specialty');
    if (!isSelf) fields.push('role', 'is_active'); // a manager can't demote or deactivate themselves
  } else if (actor.role === ROLES.RECEPTIONIST && !isSelf) {
    fields.push('tipo_documento', 'numero_documento');
  }

  return fields;
};