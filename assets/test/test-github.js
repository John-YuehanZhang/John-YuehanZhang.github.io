/*
 * GitHub contents API client for /test/ (review of the test instances).
 *
 * Reads and writes files under test_review/ on the branch review-data
 * of the private repository named in the vault (cfg = { token, owner, repo }
 * as opened by PlanCrypto; cfg.path, the plan file, is not used here).
 * Errors are PlanGitHub.GitHubError objects, so PlanGitHub.describe() gives
 * the same Chinese messages as /plan/.
 */
(function () {
  "use strict";

  var API = "https://api.github.com";
  var BRANCH = "review-data";
  // the data directory: test_review/ by default; a page may name another one (data-prefix on #test-app)
  var APP = document.getElementById("test-app");
  var PREFIX = (APP && /^[a-z_]+\/$/.test(APP.getAttribute("data-prefix") || "") && APP.getAttribute("data-prefix")) || "test_review/";
  var G = window.PlanGitHub;
  var C = window.PlanCrypto;

  function headers(cfg, accept, json) {
    var h = {
      "Authorization": "Bearer " + cfg.token,
      "Accept": accept || "application/vnd.github+json"
    };
    if (json) h["Content-Type"] = "application/json";
    return h;
  }

  async function request(cfg, method, url, accept, body) {
    try {
      return await fetch(url, {
        method: method,
        cache: "no-store",
        headers: headers(cfg, accept, !!body),
        body: body ? JSON.stringify(body) : undefined
      });
    } catch (e) {
      throw new G.GitHubError("network", 0, "网络连接失败");
    }
  }

  function repoUrl(cfg) {
    return API + "/repos/" + encodeURIComponent(cfg.owner) + "/" + encodeURIComponent(cfg.repo);
  }

  // `name` is relative to test_review/ and may contain "/".
  function fileUrl(cfg, name, withRef) {
    var u = repoUrl(cfg) + "/contents/" + (PREFIX + name).split("/").map(encodeURIComponent).join("/");
    return withRef ? u + "?ref=" + encodeURIComponent(BRANCH) : u;
  }

  // Same classification as plan-github.js.
  async function fail(res) {
    var msg = "";
    try { msg = (await res.json()).message || ""; } catch (e) { /* ignore */ }
    if (res.status === 401) return new G.GitHubError("auth", 401, msg);
    var retryAfter = Number(res.headers.get("retry-after"));
    var remaining = res.headers.get("x-ratelimit-remaining");
    if (res.status === 429 || (res.status === 403 &&
        (retryAfter > 0 || remaining === "0" || /rate limit/i.test(msg)))) {
      var reset = Number(res.headers.get("x-ratelimit-reset"));
      var wait = retryAfter > 0 ? retryAfter * 1000
        : remaining === "0" && reset > 0 ? Math.max(0, reset * 1000 - Date.now())
        : 60000;
      return new G.GitHubError("ratelimit", res.status, msg, Math.min(wait, 3600000) + 1000);
    }
    if (res.status === 409 || res.status === 422) return new G.GitHubError("conflict", res.status, msg);
    if (res.status === 403 || res.status === 404) return new G.GitHubError("noaccess", res.status, msg);
    return new G.GitHubError("other", res.status, msg);
  }

  async function checkRepo(cfg) {
    var res = await request(cfg, "GET", repoUrl(cfg));
    if (!res.ok) throw await fail(res);
  }

  // A missing file is reported as null, but only once the repository itself is
  // reachable (a 404 also means "no access").
  async function missing(cfg) {
    await checkRepo(cfg);
    return null;
  }

  // Parsed JSON of a (possibly large) data file, or null if it does not exist.
  async function readData(cfg, name) {
    var res = await request(cfg, "GET", fileUrl(cfg, name, true), "application/vnd.github.raw+json");
    if (res.status === 404) return missing(cfg);
    if (!res.ok) throw await fail(res);
    var text = await res.text();
    try {
      return JSON.parse(text);
    } catch (e) {
      throw new G.GitHubError("other", res.status, "文件内容不是有效的 JSON：" + name);
    }
  }

  function decodeB64Utf8(s) {
    return new TextDecoder().decode(C.fromB64(s || ""));
  }

  function encodeUtf8B64(text) {
    return C.toB64(new TextEncoder().encode(text));
  }

  // Returns { data, sha } or null when the file does not exist yet.
  async function readFile(cfg, name) {
    var res = await request(cfg, "GET", fileUrl(cfg, name, true));
    if (res.status === 404) return missing(cfg);
    if (!res.ok) throw await fail(res);
    var meta = await res.json();
    var data;
    try {
      data = JSON.parse(decodeB64Utf8(meta.content));
    } catch (e) {
      throw new G.GitHubError("other", res.status, "文件内容不是有效的 JSON：" + name);
    }
    return { data: data, sha: meta.sha };
  }

  // Writes `obj` as JSON; `sha` is the version being replaced (null for a new file).
  // Returns the new sha. A stale sha gives a GitHubError of kind "conflict".
  async function writeFile(cfg, name, obj, sha, message) {
    var body = {
      message: message || ("Update " + PREFIX + name),
      content: encodeUtf8B64(JSON.stringify(obj, null, 1) + "\n"),
      branch: BRANCH
    };
    if (sha) body.sha = sha;
    var res = await request(cfg, "PUT", fileUrl(cfg, name, false), null, body);
    if (!res.ok) throw await fail(res);
    var data = await res.json();
    return data.content.sha;
  }

  window.TestGitHub = {
    BRANCH: BRANCH,
    PREFIX: PREFIX,
    readData: readData,
    readFile: readFile,
    writeFile: writeFile
  };
})();
