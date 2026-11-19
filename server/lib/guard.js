// Helpers for /api/admin/* handlers. The middleware stores the resolved session in
// context.data.auth ({ session, user } | null). Usage inside a handler:
//   const denied = requirePermission(context, "users.manage");
//   if (denied) return denied;
import { hasPermission } from "../../src/lib/admin/permissions.js";
import { fail } from "./http.js";

export const getAuth = (context) => context.data?.auth ?? null;

export function requireUser(context) {
  return getAuth(context) ? null : fail(401, "unauthorized", "請先登入");
}

export function requireRole(context, ...roles) {
  const auth = getAuth(context);
  if (!auth) return fail(401, "unauthorized", "請先登入");
  return roles.includes(auth.user.role) ? null : fail(403, "forbidden", "沒有權限執行這個操作");
}

export function requirePermission(context, permission) {
  const auth = getAuth(context);
  if (!auth) return fail(401, "unauthorized", "請先登入");
  return hasPermission(auth.user.role, permission) ? null : fail(403, "forbidden", "沒有權限執行這個操作");
}
