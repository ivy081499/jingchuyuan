// GET /api/admin/me — current user and permissions (login required by middleware).
import { getAuth } from "../../../server/lib/guard.js";
import { fail, ok } from "../../../server/lib/http.js";
import { permissionsFor, ROLES } from "../../../src/lib/admin/permissions.js";

export function onRequestGet(context) {
  const auth = getAuth(context);
  if (!auth) return fail(401, "unauthorized", "請先登入");
  const { user } = auth;
  return ok({
    user: { ...user, roleLabel: ROLES[user.role] || user.role },
    permissions: permissionsFor(user.role),
    session: { remember: auth.session.remember },
  });
}
