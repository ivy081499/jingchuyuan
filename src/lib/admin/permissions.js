// Role / permission matrix (spec M03). Shared by the API (enforcement) and the
// admin UI (which only hides buttons — never relied on for security).
export const ROLES = {
  super_admin: "超級管理員",
  editor: "編輯者",
  support: "客服",
};

export const ROLE_PERMISSIONS = {
  super_admin: [
    "dashboard.view",
    "content.edit",
    "media.view",
    "media.edit",
    "publish",
    "form_settings.manage",
    "inquiries.view",
    "inquiries.update",
    "inquiries.delete",
    "inquiries.export",
    "users.manage",
    "audit.view",
    "system.manage",
  ],
  editor: ["dashboard.view", "content.edit", "media.view", "media.edit", "publish"],
  support: ["dashboard.view", "media.view", "inquiries.view", "inquiries.update"],
};

export const isRole = (role) => Object.hasOwn(ROLES, role);
export const permissionsFor = (role) => (isRole(role) ? [...ROLE_PERMISSIONS[role]] : []);
export const hasPermission = (role, permission) => permissionsFor(role).includes(permission);
