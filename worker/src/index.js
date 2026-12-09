/**
 * StatusPage 定时触发器。
 *
 * 线上部署（Worker `statuspage-cron` + Cron Trigger + `GITHUB_TOKEN` secret）已于
 * 2026-12-10 删除，本文件仅为保留的源码；下面的描述是它当年的工作方式。
 *
 * Cloudflare Worker 的 Cron Trigger 每 10 分钟醒来一次，调用 GitHub API
 * 触发 `collect.yml`（workflow_dispatch）。GitHub Actions 自带的 schedule
 * 在新仓库上实测不可靠（注册延迟数小时、之后也可能被调度器丢弃），
 * 所以用这层「外部闹钟」保证采集节奏。
 *
 * 需要的 secret：GITHUB_TOKEN（fine-grained PAT，仅 statuspage 仓库、Actions: Write）。
 * 变量：GITHUB_OWNER / GITHUB_REPO / GITHUB_WORKFLOW / GIT_REF。
 */

const GITHUB_API = "https://api.github.com";
const USER_AGENT = "statuspage-cron/1.0";

function json(data, status) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

async function dispatchWorkflow(env, requestId) {
  const owner = env.GITHUB_OWNER;
  const repo = env.GITHUB_REPO;
  const workflow = env.GITHUB_WORKFLOW;
  const ref = env.GIT_REF || "main";
  const token = env.GITHUB_TOKEN;

  if (!token) {
    throw new Error("缺少 GITHUB_TOKEN secret");
  }

  const url =
    GITHUB_API +
    "/repos/" +
    encodeURIComponent(owner) +
    "/" +
    encodeURIComponent(repo) +
    "/actions/workflows/" +
    encodeURIComponent(workflow) +
    "/dispatches";

  const started = Date.now();
  const resp = await fetch(url, {
    method: "POST",
    headers: {
      authorization: "Bearer " + token,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": USER_AGENT,
    },
    body: JSON.stringify({ ref: ref }),
  });

  const elapsed = Date.now() - started;
  if (resp.status !== 204) {
    const body = (await resp.text()).slice(0, 300);
    console.log(
      "dispatch failed status=" + resp.status + " elapsed=" + elapsed + "ms body=" + body,
    );
    throw new Error("GitHub workflow 触发失败: HTTP " + resp.status);
  }

  console.log("dispatched " + owner + "/" + repo + " " + workflow + " ref=" + ref + " in " + elapsed + "ms");
  return { ok: true, elapsedMs: elapsed, ref: ref };
}

export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(
      dispatchWorkflow(env, controller && controller.scheduledTime).catch((err) => {
        console.log("scheduled dispatch error: " + (err && err.message));
        throw err;
      }),
    );
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return json({
        ok: true,
        service: "statuspage-cron",
        description: "定时触发 debug-zhang/statuspage 的 collect workflow",
        target: env.GITHUB_OWNER + "/" + env.GITHUB_REPO + " " + env.GITHUB_WORKFLOW,
        now: new Date().toISOString(),
      });
    }
    return json(
      {
        ok: true,
        service: "statuspage-cron",
        endpoints: ["/health"],
        note: "只有 Cron Trigger 会触发采集，HTTP 端点只做健康检查",
      },
      200,
    );
  },
};
