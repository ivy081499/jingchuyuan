// POST /api/admin/auth/logout — always succeeds and clears the cookie.
import { audit } from "../../../../server/lib/audit.js";
import { ok } from "../../../../server/lib/http.js";
import { clearSessionCookie, deleteSession } from "../../../../server/lib/session.js";

export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = context.data.auth;
  if (auth) {
    await deleteSession(env, auth.session.id);
    await audit(env, request, { actorId: auth.user.id, action: "logout", target: auth.user.email });
  }
  return ok({ message: "已登出" }, { "Set-Cookie": clearSessionCookie(request) });
}
