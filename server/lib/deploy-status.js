// Deploy status from the Cloudflare Pages API (spec M16 部署狀態). Only used when CF_ACCOUNT_ID,
// CF_PAGES_PROJECT and CF_API_TOKEN are all set (production); locally it is never called.
// UNTESTED against the real API: written from the documented endpoint
//   GET /client/v4/accounts/{account_id}/pages/projects/{project_name}/deployments
// whose result items carry { id, created_on, latest_stage: { name, status } }.

export const deployApiConfigured = (env) => Boolean(env.CF_ACCOUNT_ID && env.CF_PAGES_PROJECT && env.CF_API_TOKEN);

// latest_stage → our status. The last stage is "deploy"; failure / canceled at any stage ends the deployment.
function mapStage(stage) {
  if (!stage) return "in-progress";
  if (stage.status === "failure" || stage.status === "canceled") return "failure";
  if (stage.name === "deploy" && stage.status === "success") return "success";
  return "in-progress";
}

/**
 * Status of the deployment started for a version: by deploy id when the hook returned one,
 * otherwise the oldest production deployment created after the deploy was started (publish or redeploy).
 * @returns {Promise<"in-progress" | "success" | "failure" | null>} null when it cannot be determined
 */
export async function fetchDeployStatus(env, { deployId, startedAt }) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CF_ACCOUNT_ID)}/pages/projects/${encodeURIComponent(env.CF_PAGES_PROJECT)}/deployments`;
  try {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${env.CF_API_TOKEN}` }, signal: AbortSignal.timeout(10000) });
    if (!response.ok) {
      console.error("pages-api-failed", response.status);
      return null;
    }
    const body = await response.json();
    const list = Array.isArray(body?.result) ? body.result : [];
    const match = deployId
      ? list.find((d) => d.id === deployId)
      : list
          .filter((d) => (!d.environment || d.environment === "production") && Date.parse(d.created_on) >= startedAt - 5000)
          .sort((a, b) => Date.parse(a.created_on) - Date.parse(b.created_on))[0];
    return match ? mapStage(match.latest_stage) : null;
  } catch (error) {
    console.error("pages-api-error", error instanceof Error ? error.message : String(error));
    return null;
  }
}
