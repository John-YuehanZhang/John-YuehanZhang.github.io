/*
 * /test/ — manual screening of the test instances (keep / drop).
 *
 * Unlock exactly as on /plan/: the password opens assets/plan/vault.json
 * (PlanCrypto.open with purpose "vault") to get { token, owner, repo }; the
 * remembered keys of plan-remember.js are used if still valid. The review data
 * lives in the private repository, branch review-data, directory test_review/
 * (index.json, inst/<key>.json, decisions.json); see test-github.js.
 *
 * Everything that names the content of the data (fact labels and their wording,
 * legend texts, class / tag / reference names, notes, the summary line, the texts
 * of the filter / figure controls and the patch label) comes with the private
 * data in index.json "labels"; this public file only knows generic field names
 * and falls back to generic texts.
 *
 * decisions.json: { v: 1, updated: ISO, decisions: { <key>: { d: "keep"|"drop"|"none", t: ISO } } }
 * "none" is a cleared decision (撤销); it is kept so that merging by the latest
 * timestamp does not bring an older verdict back.
 */
(function () {
  "use strict";

  var C = window.PlanCrypto;
  var G = window.PlanGitHub;
  var R = window.PlanRemember;
  var T = window.TestGitHub;
  var F = window.TestFigure;

  var DECISIONS = "decisions.json";
  var LS_KEY = "tr-decisions-v1" + (window.TestGitHub && window.TestGitHub.PREFIX && window.TestGitHub.PREFIX !== "test_review/" ? ":" + window.TestGitHub.PREFIX : "");   // local mirror: index version, instance keys and verdicts only
  var SAVE_DELAY_MS = 800;
  var RETRY_DELAY_MS = 15000;
  var PREFETCH = 2;
  var KEY_CLICK_GUARD_MS = 400;     // keyboard "clicks" on 保留 / 删掉 right after a new instance are ignored
  var KEY_GUARD_MS = 300;           // K / D / 1 / 2 right after the shown instance changed are ignored
  var LS_LEGEND = "tr-legend-open"; // "1" | "0": whether the legend block is open (no instance data)
  var NOT_DRAWN_MSG = "图还没载入，暂时不能标记。";
  var LOAD_FAILED_MSG = "这个实例的图载入失败，不能标记。";
  // Generic texts for the controls, used when the private labels do not give them.
  var UI_DEFAULT = { filter_ref: "来源", opt_orig: "叠加层 A", opt_aux: "叠加层 B", opt_input: "简化视图" };

  // Display names (classes, tags, reference kinds, fact labels, legend) come with
  // the private data (index.json "labels"), so this public file names none of them.
  var L = emptyLabels();
  var VERDICT_ZH = { keep: "保留", drop: "删掉" };
  var LEGEND_KINDS = ["patch", "data", "bX", "bZ", "odd", "fixed", "X", "Z", "M", "w2", "long", "unused", "orig", "aux"];

  var app = document.getElementById("test-app");
  var lockForm = document.getElementById("pq-lock");
  var pwInput = document.getElementById("pq-password");
  var unlockBtn = document.getElementById("pq-unlock");
  var lockMsg = document.getElementById("pq-lock-msg");
  var rememberBox = document.getElementById("pq-remember");
  var board = document.getElementById("tr-board");
  var msgEl = document.getElementById("tr-msg");
  var progressEl = document.getElementById("tr-progress");
  var saveBtn = document.getElementById("tr-save");
  var posEl = document.getElementById("tr-pos");
  var keyEl = document.getElementById("tr-key");
  var verdictEl = document.getElementById("tr-verdict");
  var factsEl = document.getElementById("tr-facts");
  var figMsg = document.getElementById("tr-fig-msg");
  var fStatus = document.getElementById("tr-f-status");
  var fD = document.getElementById("tr-f-d");
  var fN = document.getElementById("tr-f-n");
  var fCls = document.getElementById("tr-f-cls");
  var fRef = document.getElementById("tr-f-ref");
  var oOrig = document.getElementById("tr-o-orig");
  var oAux = document.getElementById("tr-o-aux");
  var oInput = document.getElementById("tr-o-input");
  var jumpInput = document.getElementById("tr-jump");
  var figBox = document.getElementById("tr-figure");
  var keepBtn = document.getElementById("tr-keep");
  var dropBtn = document.getElementById("tr-drop");
  var decideMsg = document.getElementById("tr-decide-msg");
  var notesEl = document.getElementById("tr-notes");
  var summaryEl = document.getElementById("tr-summary");
  var legendBox = document.getElementById("tr-legend-box");

  // One object per unlocked session (as on /plan/).
  // { cfg, index: [rows], byKey, decisions: {key: {d,t}}, sha, dirty, saving, saveTimer,
  //   cache: {key: Promise}, current: key, drawnKey: key whose figure is on screen, failed }
  var state = null;
  var unlocking = false;
  var fig = null;

  if (window.top !== window.self || window.opener) {
    lockMsg.textContent = "出于安全原因，这个页面只能直接打开（不能嵌在其他页面里或由脚本弹出）。";
    unlockBtn.disabled = true;
    return;
  }
  if (!window.crypto || !crypto.subtle) {
    lockMsg.textContent = "这个浏览器不支持所需的加密功能，请换用新版浏览器并通过 https 打开。";
    unlockBtn.disabled = true;
    return;
  }

  /* ---------- helpers ---------- */

  function pad2(n) { return ("0" + n).slice(-2); }
  function isoNow() { return new Date().toISOString(); }
  function str(v) { return v === null || v === undefined ? "" : String(v); }

  function setLockMsg(text, isError) {
    lockMsg.textContent = text;
    lockMsg.classList.toggle("pq-msg--error", !!isError);
  }

  function setMsg(text, isError) {
    msgEl.textContent = text || "";
    msgEl.classList.toggle("pq-msg--error", !!isError);
  }

  function fmtExpiry(ms) {
    var d = new Date(ms);
    return (d.getMonth() + 1) + "月" + d.getDate() + "日 " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }

  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  function validKey(k) { return typeof k === "string" && /^[A-Za-z0-9_.-]{1,100}$/.test(k); }

  function sanitizeDecisions(obj) {
    var out = {};
    var src = obj && typeof obj === "object" && obj.decisions && typeof obj.decisions === "object" ? obj.decisions : {};
    Object.keys(src).forEach(function (k) {
      var e = src[k];
      if (!validKey(k) || !e || typeof e !== "object") return;
      if (e.d !== "keep" && e.d !== "drop" && e.d !== "none") return;
      if (typeof e.t !== "string" || isNaN(Date.parse(e.t))) return;
      out[k] = { d: e.d, t: e.t };
    });
    return out;
  }

  // Per instance, the entry with the later timestamp wins (ties: `b`).
  function merge(a, b) {
    var out = {};
    Object.keys(a).forEach(function (k) { out[k] = a[k]; });
    Object.keys(b).forEach(function (k) {
      if (!out[k] || Date.parse(b[k].t) >= Date.parse(out[k].t)) out[k] = b[k];
    });
    return out;
  }

  function sameDecisions(a, b) {
    var ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (var i = 0; i < ka.length; i++) {
      var x = a[ka[i]], y = b[ka[i]];
      if (!y || x.d !== y.d || x.t !== y.t) return false;
    }
    return true;
  }

  function fileObject(dec) {
    var keys = Object.keys(dec).sort();
    var out = {};
    keys.forEach(function (k) { out[k] = dec[k]; });
    return { v: 1, updated: isoNow(), decisions: out };
  }

  // The local copy belongs to one version of the index ("generated"); a copy made
  // for another version (or without one) is dropped, never merged.
  function loadLocal(generated) {
    var obj;
    try { obj = JSON.parse(localStorage.getItem(LS_KEY) || "null"); } catch (e) { obj = null; }
    if (!obj) return {};
    if (!generated || typeof obj.generated !== "string" || obj.generated !== generated) {
      dropLocal();
      return {};
    }
    return sanitizeDecisions(obj);
  }

  function saveLocal(dec) {
    if (!state) return;
    var obj = fileObject(dec);
    obj.generated = state.generated;
    try { localStorage.setItem(LS_KEY, JSON.stringify(obj)); } catch (e) { /* storage blocked */ }
  }

  function dropLocal() {
    try { localStorage.removeItem(LS_KEY); } catch (e) { /* storage blocked */ }
  }

  // Error texts of PlanGitHub.describe, with the /plan/ wording ("计划") replaced
  // where the review data is meant.
  function describe(e) {
    if (e instanceof G.GitHubError) {
      if (e.kind === "noaccess") return "令牌没有读写筛选数据的权限（需要该仓库的 Contents 读写权限），或筛选数据分支 " + T.BRANCH + " 不存在。";
      if (e.kind === "conflict") return "筛选数据已在其他设备上被修改，合并后仍未能写入。";
      if (e.kind === "missing") return "筛选数据里缺少文件：" + str(e.message);
      if (e.kind === "auth") return "GitHub 令牌无效或已过期。请在 /plan/ 页面的设置里更新令牌，然后重新打开这个页面。";
    }
    return G.describe(e);
  }

  /* ---------- labels from the private index ---------- */

  function emptyLabels() {
    return { cls: {}, tags: {}, reference: {}, reference_short: {}, reference_note: {}, status_note: {}, ui: {},
      summary: null, facts: null, legend: null };
  }

  function readLabels(lab) {
    var out = emptyLabels();
    lab = lab && typeof lab === "object" ? lab : {};
    ["cls", "tags", "reference", "reference_short", "reference_note", "status_note", "ui"].forEach(function (k) {
      out[k] = lab[k] && typeof lab[k] === "object" && !Array.isArray(lab[k]) ? lab[k] : {};
    });
    out.facts = Array.isArray(lab.facts) ? lab.facts : null;
    out.legend = Array.isArray(lab.legend) ? lab.legend : null;
    // summary: one template or a list of alternatives (the first that resolves)
    out.summary = typeof lab.summary === "string" ? [lab.summary] :
      Array.isArray(lab.summary) ? lab.summary.filter(function (t) { return typeof t === "string" && t; }) : null;
    return out;
  }

  // Texts of the filter and figure controls (from the labels, else generic ones).
  function applyUiLabels(on) {
    [["tr-f-ref-t", "filter_ref"], ["tr-o-orig-t", "opt_orig"], ["tr-o-aux-t", "opt_aux"], ["tr-o-input-t", "opt_input"]].forEach(function (p) {
      var t = L.ui[p[1]];
      document.getElementById(p[0]).textContent = on ? (typeof t === "string" && t ? t : UI_DEFAULT[p[1]]) : "";
    });
  }

  function lab(map, v) {
    var t = map && Object.prototype.hasOwnProperty.call(map, v) ? map[v] : null;
    return typeof t === "string" ? t : str(v);
  }

  function verdict(k) {
    var e = state && state.decisions[k];
    return e && (e.d === "keep" || e.d === "drop") ? e.d : null;
  }

  /* ---------- vault / unlock (as on /plan/) ---------- */

  async function loadVault() {
    var res;
    try {
      res = await fetch(app.dataset.vault, { cache: "no-store" });
    } catch (e) {
      throw new Error("网络连接失败");
    }
    if (res.status === 404) return null;
    if (!res.ok) throw new Error("无法读取加密的令牌文件（" + res.status + "）");
    return res.json();
  }

  // Returns { vaultKey } or { error: "badpw" | "busy" | "nodata" }.
  // `persist`: keep the local copy of the decisions after they are saved
  // (only when this device is remembered).
  async function openSession(vault, vaultKey, persist) {
    var cfg;
    try {
      cfg = await C.open(vaultKey, "vault", vault);
    } catch (e) {
      return { error: "badpw" };
    }
    cfg = { token: cfg.token, owner: cfg.owner, repo: cfg.repo };
    var idx = await T.readData(cfg, "index.json");
    if (state) return { error: "busy" };
    if (!idx || !Array.isArray(idx.instances)) return { error: "nodata" };
    var remote = await T.readFile(cfg, DECISIONS);
    if (state) return { error: "busy" };

    L = readLabels(idx.labels);
    applyUiLabels(true);
    var generated = typeof idx.generated === "string" ? idx.generated : "";
    var rows = idx.instances.filter(function (r) { return r && validKey(r.key); });
    var byKey = {};
    rows.forEach(function (r) { byKey[r.key] = r; });
    var remoteDec = remote ? sanitizeDecisions(remote.data) : {};
    var local = loadLocal(generated);
    Object.keys(local).forEach(function (k) { if (!byKey[k]) delete local[k]; });
    var decisions = merge(remoteDec, local);
    state = {
      cfg: cfg, index: rows, byKey: byKey, decisions: decisions,
      sha: remote ? remote.sha : null, dirty: false, saving: false, saveTimer: null,
      cache: {}, current: null, drawnKey: null, failed: false, version: 0,
      generated: generated, persist: !!persist, history: [], shownAt: 0
    };
    // Without "remember this device" the local copy only bridges unsaved decisions.
    if (state.persist || !sameDecisions(decisions, remoteDec)) saveLocal(decisions);
    else dropLocal();
    pwInput.value = "";
    setLockMsg("");
    lockForm.hidden = true;
    board.hidden = false;
    buildFilters();
    if (!fig) fig = F.create(figBox);
    buildLegend();
    var first = nextUndecided(null, false) || (filtered()[0] || {}).key || null;
    show(first);
    if (!sameDecisions(decisions, remoteDec)) {
      state.dirty = true;
      scheduleSave(state, 0);
    } else {
      renderSave();
    }
    return { vaultKey: vaultKey };
  }

  function describeOpenError(r) {
    if (r.error === "badpw") return "密码错误。";
    if (r.error === "nodata") return "分支 " + T.BRANCH + " 上还没有 " + T.PREFIX + "index.json（筛选数据还没上传）。";
    return "";
  }

  lockForm.addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var password = pwInput.value;
    if (!password || unlocking || state) return;
    unlocking = true;
    unlockBtn.disabled = true;
    setLockMsg("正在解锁…");
    try {
      var vault = await loadVault();
      if (!vault) {
        setLockMsg("加密的令牌文件还没有设置好，暂时无法打开筛选数据。", true);
        return;
      }
      var vaultKey = await C.keyFor(password, vault);
      var r = await openSession(vault, vaultKey, rememberBox.checked);
      if (r.error) {
        if (r.error !== "busy") setLockMsg(describeOpenError(r), true);
        return;
      }
      var note = "已载入 " + state.index.length + " 个实例";
      if (rememberBox.checked) {
        // Keep a still-valid record (it may also hold the plan's key); otherwise
        // remember the vault key, which also opens a plan sealed with the same password.
        var rec = await R.load();
        if (!rec || rec.vaultKey.salt !== vault.salt || rec.vaultKey.iterations !== vault.iterations) {
          await R.save(vaultKey, vaultKey);
        }
        note += "（这台设备 24 小时内不用再输密码）";
      } else {
        await R.clear();
      }
      setMsg(note);
    } catch (e) {
      setLockMsg(describe(e), true);
    } finally {
      unlocking = false;
      unlockBtn.disabled = false;
    }
  });

  // Unticking "remember this device" also forgets the local copy of the decisions
  // (unless a session still has unsaved ones; then it goes once they are saved).
  rememberBox.addEventListener("change", function () {
    if (rememberBox.checked) return;
    if (state) state.persist = false;
    if (!state || (!state.dirty && !state.saving)) dropLocal();
  });

  (async function autoUnlock() {
    unlocking = true;
    unlockBtn.disabled = true;
    try {
      var vault;
      try {
        vault = await loadVault();
      } catch (e) {
        return;
      }
      if (!vault) return;
      var rec = await R.load();
      if (!rec || state) return;
      if (rec.vaultKey.salt !== vault.salt || rec.vaultKey.iterations !== vault.iterations) {
        R.clear();
        return;
      }
      setLockMsg("正在自动解锁…");
      try {
        var r = await openSession(vault, rec.vaultKey, true);
        if (r.error) {
          if (r.error === "badpw") R.clear();
          setLockMsg(describeOpenError(r), r.error === "nodata");
          return;
        }
        setMsg("已自动解锁（这台设备记住到 " + fmtExpiry(rec.expires) + "）");
      } catch (e) {
        setLockMsg(describe(e), true);
      }
    } finally {
      unlocking = false;
      unlockBtn.disabled = false;
    }
  })();

  function lock() {
    if (state) {
      clearTimeout(state.saveTimer);
      // Nothing unsaved: the private repository has it all, so forget the local copy.
      if (!state.dirty && !state.saving) dropLocal();
    }
    state = null;
    clear(factsEl);
    factsEl.dataset.shown = "";
    clear(notesEl);
    summaryEl.textContent = "";
    decideMsg.textContent = "";
    if (fig) fig.draw({}, {});
    L = emptyLabels();
    applyUiLabels(false);
    board.hidden = true;
    lockForm.hidden = false;
    setMsg("");
    pwInput.focus();
  }

  document.getElementById("tr-lock-btn").addEventListener("click", async function () {
    if (state && (state.dirty || state.saving) &&
        !confirm("还有筛选结果没有保存完，现在锁定的话它们只留在这台设备上。确定锁定吗？")) return;
    this.disabled = true;
    await R.clear();
    this.disabled = false;
    lock();
  });

  /* ---------- saving ---------- */

  function renderSave() {
    var s = state;
    if (!s) return;
    saveBtn.classList.remove("tr-save--error", "tr-save--busy");
    if (s.failed) {
      saveBtn.textContent = "保存失败，点此重试";
      saveBtn.classList.add("tr-save--error");
      saveBtn.disabled = false;
    } else if (s.saving || s.dirty) {
      saveBtn.textContent = "保存中…";
      saveBtn.classList.add("tr-save--busy");
      saveBtn.disabled = true;
    } else {
      saveBtn.textContent = "已保存";
      saveBtn.disabled = true;
    }
  }

  function scheduleSave(s, delay) {
    clearTimeout(s.saveTimer);
    s.saveTimer = setTimeout(function () { save(s); }, delay);
    renderSave();
  }

  async function save(s) {
    if (s !== state || s.saving || !s.dirty) return;
    s.saving = true;
    s.failed = false;
    renderSave();
    var startVersion = s.version;
    try {
      var tries = 0;
      for (;;) {
        try {
          var obj = fileObject(s.decisions);
          s.sha = await T.writeFile(s.cfg, DECISIONS, obj, s.sha, "Update test review decisions");
          break;
        } catch (e) {
          if (!(e instanceof G.GitHubError) || e.kind !== "conflict" || ++tries > 3) throw e;
          // Someone else wrote the file: re-read, merge per instance by timestamp, write again.
          var remote = await T.readFile(s.cfg, DECISIONS);
          if (s !== state) return;
          s.sha = remote ? remote.sha : null;
          var merged = merge(remote ? sanitizeDecisions(remote.data) : {}, s.decisions);
          s.decisions = merged;
          saveLocal(merged);
          render();
        }
      }
      if (s !== state) return;
      if (s.version === startVersion) s.dirty = false;
      if (!s.dirty && !s.persist) dropLocal();
      setMsg("");
    } catch (e) {
      if (s !== state) return;
      s.failed = true;
      var text = describe(e);
      setMsg(text + " 筛选结果已保存在这台设备上，可以点“保存失败，点此重试”或“导出结果”。", true);
      var wait = e instanceof G.GitHubError && e.kind === "ratelimit" ? e.retryAfterMs : RETRY_DELAY_MS;
      if (e.kind !== "auth") {
        clearTimeout(s.saveTimer);
        s.saveTimer = setTimeout(function () { save(s); }, wait);
      }
    } finally {
      if (s === state) {
        s.saving = false;
        renderSave();
        if (s.dirty && !s.failed) scheduleSave(s, SAVE_DELAY_MS);
      }
    }
  }

  saveBtn.addEventListener("click", function () {
    if (state && state.failed) {
      clearTimeout(state.saveTimer);
      save(state);
    }
  });

  window.addEventListener("beforeunload", function (ev) {
    if (state && (state.dirty || state.saving)) {
      ev.preventDefault();
      ev.returnValue = "";
    }
  });

  document.getElementById("tr-export").addEventListener("click", function () {
    if (!state) return;
    var blob = new Blob([JSON.stringify(fileObject(state.decisions), null, 1) + "\n"], { type: "application/json" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "decisions.json";
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  });

  /* ---------- decisions ---------- */

  // Records a verdict ("keep" | "drop") or clears it ("none") for instance k.
  function setDecision(s, k, d) {
    s.decisions[k] = { d: d, t: isoNow() };
    s.version++;
    s.dirty = true;
    saveLocal(s.decisions);
    scheduleSave(s, SAVE_DELAY_MS);
    return s.decisions[k];
  }

  function decide(d) {
    var s = state;
    if (!s || !s.current) return;
    var k = s.current;
    if (d === "none") {
      if (!verdict(k)) return;
      setDecision(s, k, "none");
      // a per-instance undo also takes that instance out of the history
      s.history = s.history.filter(function (h) { return h.key !== k; });
      render();
      return;
    }
    // No verdict without the figure of this instance on screen.
    if (s.drawnKey !== k) {
      decideMsg.textContent = s.failedKey === k ? LOAD_FAILED_MSG : NOT_DRAWN_MSG;
      return;
    }
    var prev = s.decisions[k] ? s.decisions[k].d : "none";
    var prevT = s.decisions[k] ? s.decisions[k].t : null;
    var entry = setDecision(s, k, d);
    s.history.push({ key: k, prev: prev, prevT: prevT, t: entry.t });
    if (s.history.length > 500) s.history.shift();
    var nxt = nextUndecided(k, true);
    if (nxt) { show(nxt); return; }
    setMsg("当前筛选下已经没有未看的实例了。");
    render();
  }

  // Undoes the most recent decision of this session and shows that instance again,
  // whatever the filter (it may then be outside the filter; the position shows "–").
  function undoLast() {
    var s = state;
    if (!s) return;
    while (s.history.length) {
      var h = s.history.pop();
      var cur = s.decisions[h.key];
      if (!cur || cur.t !== h.t) continue;   // changed since (merged from elsewhere)
      var back = setDecision(s, h.key, h.prev === "keep" || h.prev === "drop" ? h.prev : "none");
      // The decision restored here is the one the entry below recorded (keep then
      // drop on one instance): let that entry stay undoable, so U walks back further.
      var below = s.history[s.history.length - 1];
      if (below && below.key === h.key && h.prevT && below.t === h.prevT) below.t = back.t;
      setMsg("已撤销 " + h.key + " 的决定。");
      show(h.key);
      return;
    }
    setMsg("这次打开以来还没有可以撤销的决定。");
    render();
  }

  // After a click on a decision button the focus goes to the figure, so Enter or
  // Space cannot give a verdict to the instance that has just appeared.
  function focusFigure() {
    var a = document.activeElement;
    if (a && a !== document.body && a.blur) a.blur();
    try { figBox.focus({ preventScroll: true }); } catch (e) { figBox.focus(); }
  }

  function decisionClick(d) {
    return function (ev) {
      // ev.detail === 0: generated by Enter / Space on the focused button.
      if (ev.detail === 0 && state && performance.now() - state.shownAt < KEY_CLICK_GUARD_MS) return;
      decide(d);
      focusFigure();
    };
  }

  keepBtn.addEventListener("click", decisionClick("keep"));
  dropBtn.addEventListener("click", decisionClick("drop"));
  document.getElementById("tr-undo").addEventListener("click", function () { decide("none"); focusFigure(); });
  document.getElementById("tr-undo-last").addEventListener("click", function () { undoLast(); focusFigure(); });

  /* ---------- filters and navigation ---------- */

  function fillSelect(sel, values, label) {
    var keep = sel.value;
    clear(sel);
    var all = document.createElement("option");
    all.value = "";
    all.textContent = "全部";
    sel.appendChild(all);
    values.forEach(function (v) {
      var o = document.createElement("option");
      o.value = String(v);
      o.textContent = label ? label(v) : String(v);
      sel.appendChild(o);
    });
    sel.value = values.map(String).indexOf(keep) >= 0 ? keep : "";
  }

  function uniq(field) {
    var seen = {}, out = [];
    state.index.forEach(function (r) {
      var v = r[field];
      if (v === undefined || v === null || seen[v]) return;
      seen[v] = 1;
      out.push(v);
    });
    return out.sort(function (a, b) { return typeof a === "number" ? a - b : String(a) < String(b) ? -1 : 1; });
  }

  function buildFilters() {
    fillSelect(fD, uniq("d"));
    fillSelect(fN, uniq("N"));
    fillSelect(fCls, uniq("cls"), function (v) { var t = lab(L.cls, v); return t !== str(v) ? t + "（" + v + "）" : str(v); });
    fillSelect(fRef, uniq("reference"), function (v) { return lab(L.reference_short, v); });
  }

  function matches(r) {
    var st = fStatus.value;
    var v = verdict(r.key);
    if (st === "todo" && v) return false;
    if ((st === "keep" || st === "drop") && v !== st) return false;
    if (fD.value && String(r.d) !== fD.value) return false;
    if (fN.value && String(r.N) !== fN.value) return false;
    if (fCls.value && String(r.cls) !== fCls.value) return false;
    if (fRef.value && String(r.reference) !== fRef.value) return false;
    return true;
  }

  function filtered() { return state.index.filter(matches); }

  // Next instance after `from` (in index order, wrapping) that matches the filter
  // and has no verdict; `skipSelf` excludes `from` itself.
  function nextUndecided(from, skipSelf) {
    var rows = state.index;
    var n = rows.length;
    var start = from && state.byKey[from] ? rows.indexOf(state.byKey[from]) : -1;
    for (var i = 1; i <= n; i++) {
      var r = rows[(start + i + n) % n];
      if (skipSelf && r.key === from) continue;
      if (!verdict(r.key) && matches(r)) return r.key;
    }
    return null;
  }

  function step(delta) {
    var list = filtered();
    if (!list.length) return;
    var i = list.indexOf(state.byKey[state.current]);
    if (i < 0) {
      // current is outside the filter: go to the nearest one in index order
      var pos = state.index.indexOf(state.byKey[state.current]);
      var j;
      for (j = 0; j < list.length && state.index.indexOf(list[j]) < pos; j++) { /* find */ }
      i = delta > 0 ? j - 1 : j;
    }
    var k = Math.min(list.length - 1, Math.max(0, i + delta));
    show(list[k].key);
  }

  [fStatus, fD, fN, fCls, fRef].forEach(function (sel) {
    sel.addEventListener("change", function () {
      if (!state) return;
      var list = filtered();
      if (list.length && list.indexOf(state.byKey[state.current]) < 0) show(list[0].key);
      else render();
      // Let the shortcuts work again at once (typed letters would otherwise pick options).
      focusFigure();
    });
  });

  document.getElementById("tr-prev").addEventListener("click", function () { if (state) step(-1); });
  document.getElementById("tr-next").addEventListener("click", function () { if (state) step(1); });
  document.getElementById("tr-next-todo").addEventListener("click", function () { goNextTodo(); });

  function goNextTodo() {
    if (!state) return;
    var k = nextUndecided(state.current, true);
    if (k) show(k); else setMsg("当前筛选下已经没有未看的实例了。");
  }

  [oOrig, oAux, oInput].forEach(function (b) {
    b.addEventListener("change", function () {
      if (state && state.current) drawCurrent(false);
      focusFigure();
    });
  });

  // 跳到: a position (1..n within the current filter) or an instance key.
  jumpInput.addEventListener("keydown", function (e) {
    if (e.key === "Escape") { jumpInput.value = ""; focusFigure(); return; }
    if (e.key !== "Enter" || !state) return;
    e.preventDefault();
    var q = jumpInput.value.trim();
    if (!q) return;
    var list = filtered();
    var target = null;
    if (/^[0-9]+$/.test(q)) {
      var n = parseInt(q, 10);
      if (n >= 1 && n <= list.length) target = list[n - 1].key;
      else { setMsg("当前筛选下只有 " + list.length + " 个实例，请输入 1 到 " + list.length + " 之间的序号。", true); return; }
    } else if (validKey(q) && state.byKey[q]) {
      target = q;
    } else {
      setMsg("没有找到这个实例名。", true);
      return;
    }
    setMsg("");
    jumpInput.value = "";
    show(target);
    focusFigure();
  });
  document.getElementById("tr-fit").addEventListener("click", function () { if (fig) fig.fit(); });
  document.getElementById("tr-zoom-in").addEventListener("click", function () { if (fig) fig.zoom(1.5); });
  document.getElementById("tr-zoom-out").addEventListener("click", function () { if (fig) fig.zoom(1 / 1.5); });

  // Shortcuts are skipped only where keys type text (or pick an option of a
  // focused select); checkboxes and selects give the focus back after a change.
  function isTextEntry(t) {
    if (!t || !t.tagName) return false;
    if (t.isContentEditable || t.tagName === "TEXTAREA" || t.tagName === "SELECT") return true;
    if (t.tagName !== "INPUT") return false;
    var type = (t.getAttribute("type") || "text").toLowerCase();
    return ["checkbox", "radio", "button", "submit", "reset", "range", "color", "file", "image"].indexOf(type) < 0;
  }

  document.addEventListener("keydown", function (e) {
    if (!state || board.hidden || e.ctrlKey || e.metaKey || e.altKey) return;
    if (isTextEntry(e.target)) return;
    var k = e.key;
    var t = e.target;
    // Space / Enter on the figure or the page itself: nothing (no scrolling, no click).
    if ((k === " " || k === "Spacebar" || k === "Enter") &&
        (!t || t === document.body || t === document.documentElement || figBox.contains(t))) {
      e.preventDefault();
      return;
    }
    var isKeep = k === "k" || k === "K" || k === "1";
    var isDrop = k === "d" || k === "D" || k === "2";
    var isUndo = k === "u" || k === "U";
    // A held key repeats: only the first press counts for verdicts and undo.
    if ((isKeep || isDrop || isUndo) && e.repeat) { e.preventDefault(); return; }
    // A verdict key right after the shown instance changed was meant for the previous one.
    if ((isKeep || isDrop) && performance.now() - state.shownAt < KEY_GUARD_MS) { e.preventDefault(); return; }
    var done = true;
    if (isKeep) decide("keep");
    else if (isDrop) decide("drop");
    else if (isUndo) undoLast();
    else if (k === "ArrowLeft") step(-1);
    else if (k === "ArrowRight") step(1);
    else if (k === "n" || k === "N") goNextTodo();
    else done = false;
    if (done) e.preventDefault();
  });

  /* ---------- loading instances ---------- */

  function fetchInst(k) {
    var s = state;
    if (!s.cache[k]) {
      s.cache[k] = T.readData(s.cfg, "inst/" + k + ".json").then(function (d) {
        if (!d) throw new G.GitHubError("missing", 404, "inst/" + k + ".json");
        return d;
      });
      s.cache[k].catch(function () { if (state === s) delete s.cache[k]; });
    }
    return s.cache[k];
  }

  function prefetch(k) {
    var list = filtered();
    var i = list.indexOf(state.byKey[k]);
    for (var j = 1; j <= PREFETCH && i >= 0 && i + j < list.length; j++) fetchInst(list[i + j].key).catch(function () {});
    var nu = nextUndecided(k, true);
    if (nu) fetchInst(nu).catch(function () {});
  }

  function show(k) {
    if (!state) return;
    if (state.current !== k) {
      state.shownAt = performance.now();
      decideMsg.textContent = "";
    }
    state.current = k;
    render();
    drawCurrent(true);
  }

  function drawCurrent(refit) {
    var s = state;
    var k = s.current;
    if (s.drawnKey !== k) {
      // never leave another instance's figure under this one's name
      s.drawnKey = null;
      fig.draw({}, {});
    }
    if (!k) { figMsg.textContent = "没有符合筛选条件的实例。"; renderDecideButtons(); return; }
    figMsg.textContent = "正在载入…";
    s.failedKey = null;
    fetchInst(k).then(function (inst) {
      if (state !== s || s.current !== k) return;
      figMsg.textContent = "";
      fig.draw(inst, { origChecks: oOrig.checked, aux: oAux.checked, inputOnly: oInput.checked,
        patchLabel: typeof L.ui.patch_label === "string" ? L.ui.patch_label : "" });
      if (s.drawnKey !== k) {
        s.drawnKey = k;
        s.shownAt = performance.now();   // the guard counts from when the figure appears
        decideMsg.textContent = "";
      }
      renderFacts(inst);
      renderDecideButtons();
    }, function (e) {
      if (state !== s || s.current !== k) return;
      s.drawnKey = null;
      s.failedKey = k;
      fig.draw({}, {});
      figMsg.textContent = "载入失败：" + describe(e);
      renderDecideButtons();
    });
    renderDecideButtons();
    prefetch(k);
  }

  // 保留 / 删掉 only while the current instance's figure is on screen.
  function renderDecideButtons() {
    var off = !state || !state.current || state.drawnKey !== state.current;
    keepBtn.disabled = off;
    dropBtn.disabled = off;
  }

  /* ---------- rendering ---------- */

  function render() {
    var s = state;
    if (!s) return;
    var a = 0, b = 0, c = 0;
    s.index.forEach(function (r) {
      var v = verdict(r.key);
      if (v) a++;
      if (v === "keep") b++;
      if (v === "drop") c++;
    });
    progressEl.textContent = "已看 " + a + " / " + s.index.length + " · 保留 " + b + " · 删掉 " + c;
    var list = filtered();
    var i = list.indexOf(s.byKey[s.current]);
    posEl.textContent = (i >= 0 ? "第 " + (i + 1) : "第 –") + " / " + list.length + " 个";
    var row = s.byKey[s.current];
    keyEl.textContent = row ? row.key : "";
    var v = row ? verdict(row.key) : null;
    verdictEl.textContent = v ? "已标记：" + VERDICT_ZH[v] : "未看";
    verdictEl.className = "tr-verdict" + (v ? " tr-verdict--" + v : "");
    keepBtn.classList.toggle("tr-on", v === "keep");
    dropBtn.classList.toggle("tr-on", v === "drop");
    renderDecideButtons();
    document.getElementById("tr-undo").disabled = !v;
    document.getElementById("tr-undo-last").disabled = !s.history.length;
    var shown = factsEl.dataset.shown || "";
    if (row && shown !== row.key && shown !== row.key + "#row") renderRowFacts(row);
    if (!row) { clear(factsEl); factsEl.dataset.shown = ""; }
    if ((notesEl.dataset.shown || "") !== (row ? row.key : "")) renderTop(row);
  }

  // Top of the side panel: the notes for this instance (from the private labels,
  // by its status and reference kind) and one summary line.
  function renderTop(row) {
    clear(notesEl);
    notesEl.dataset.shown = row ? row.key : "";
    summaryEl.textContent = "";
    if (!row) return;
    [["status", L.status_note, "tr-note--status"], ["reference", L.reference_note, "tr-note--ref"]].forEach(function (p) {
      var v = row[p[0]];
      if (!present(v) || !Object.prototype.hasOwnProperty.call(p[1], v) || typeof p[1][v] !== "string") return;
      var el = document.createElement("p");
      el.className = "tr-note " + p[2];
      el.textContent = p[1][v];
      notesEl.appendChild(el);
    });
    var vals = {};
    Object.keys(row).forEach(function (k) { if (k !== "key") vals[k] = row[k]; });
    vals.targets = row.letters;
    var line = resolveLine((L.summary || []).concat(["d={d} · N={N}"]), labelled(vals));
    summaryEl.textContent = line ? line.join("、") : "";
  }

  /*
   * Facts panel. The private index gives an ordered list labels.facts of
   *   { label, lines: [line, ...], empty?, if? }
   * where a line is a template string ("{n_data}（…）"), a list of alternative
   * templates (the first that resolves is used), or { t: template(s), if: field }.
   * A template resolves when every {field} has a value (not null, "", false or an
   * empty list). A line that is just "{field}" with a list value gives one entry
   * per element. An item is shown when one of its lines resolves (or it has
   * `empty`) and its `if` field has a value other than 0. Without labels.facts every value is
   * listed under its raw field name.
   */

  function present(v) {
    if (v === null || v === undefined || v === "" || v === false) return false;
    if (Array.isArray(v)) return v.length > 0;
    return typeof v !== "number" || isFinite(v);
  }

  function truthy(v) { return present(v) && v !== 0; }

  function valueText(v) {
    if (Array.isArray(v)) {
      return v.map(function (x) {
        return Array.isArray(x) ? str(x[0]) + (x.length > 1 ? "（" + x.slice(1).map(str).join("，") + "）" : "") : str(x);
      }).join("、");
    }
    if (v === true) return "是";
    return str(v);
  }

  function fill(tpl, vals) {
    if (typeof tpl !== "string") return null;
    var whole = /^\{([A-Za-z0-9_]+)\}$/.exec(tpl);
    if (whole) {
      var w = vals[whole[1]];
      if (!present(w)) return null;
      return Array.isArray(w) && w.every(function (x) { return !Array.isArray(x); }) ? w.map(str) : [valueText(w)];
    }
    var ok = true;
    var out = tpl.replace(/\{([A-Za-z0-9_]+)\}/g, function (m, name) {
      var v = vals[name];
      if (!present(v)) { ok = false; return ""; }
      return valueText(v);
    });
    return ok ? [out] : null;
  }

  function resolveLine(line, vals) {
    if (line && typeof line === "object" && !Array.isArray(line)) {
      if (typeof line.if === "string" && !truthy(vals[line.if])) return null;
      line = line.t;
    }
    var alts = Array.isArray(line) ? line : [line];
    for (var i = 0; i < alts.length; i++) {
      var r = fill(alts[i], vals);
      if (r) return r;
    }
    return null;
  }

  function addFact(dl, label, entries) {
    if (!entries.length) return;
    var dt = document.createElement("dt");
    dt.textContent = label;
    var dd = document.createElement("dd");
    if (entries.length > 1) {
      var ul = document.createElement("ul");
      entries.forEach(function (v) { var li = document.createElement("li"); li.textContent = v; ul.appendChild(li); });
      dd.appendChild(ul);
    } else {
      dd.textContent = entries[0];
    }
    dl.appendChild(dt);
    dl.appendChild(dd);
  }

  function renderFactList(vals) {
    if (!L.facts) {
      Object.keys(vals).forEach(function (k) {
        var v = vals[k];
        if (present(v) && (typeof v !== "object" || Array.isArray(v))) addFact(factsEl, k, [valueText(v)]);
      });
      return;
    }
    L.facts.forEach(function (item) {
      if (!item || typeof item !== "object") return;
      if (typeof item.if === "string" && !truthy(vals[item.if])) return;
      var entries = [];
      (Array.isArray(item.lines) ? item.lines : []).forEach(function (line) {
        var r = resolveLine(line, vals);
        if (r) entries = entries.concat(r);
      });
      if (!entries.length && typeof item.empty === "string") entries = [item.empty];
      addFact(factsEl, str(item.label), entries);
    });
  }

  function labelled(vals) {
    vals.cls = present(vals.cls) ? lab(L.cls, vals.cls) : vals.cls;
    vals.path_shape = present(vals.path_shape) ? lab(L.cls, vals.path_shape) : vals.path_shape;
    if (Array.isArray(vals.tags)) vals.tags = vals.tags.map(function (x) { return lab(L.tags, x); });
    if (present(vals.reference)) {
      vals.reference_short = lab(L.reference_short, vals.reference);
      var r = L.reference[vals.reference];
      vals.reference = typeof r === "string" ? r : present(vals.reference_text) ? str(vals.reference_text) : str(vals.reference);
    }
    if (present(vals.status)) {
      var n = L.status_note[vals.status];
      if (typeof n === "string") vals.status_note = n;
    }
    return vals;
  }

  // Before the instance file arrives: the facts from index.json.
  function renderRowFacts(r) {
    clear(factsEl);
    factsEl.dataset.shown = r.key + "#row";
    var vals = {};
    Object.keys(r).forEach(function (k) { if (k !== "key") vals[k] = r[k]; });
    vals.targets = r.letters;
    if (typeof r.n_data === "number" && typeof r.n_corridor === "number") vals.n_patch_data = r.n_data - r.n_corridor;
    renderFactList(labelled(vals));
  }

  function renderFacts(inst) {
    var f = inst.facts && typeof inst.facts === "object" ? inst.facts : {};
    clear(factsEl);
    factsEl.dataset.shown = str(inst.key);
    var vals = {};
    Object.keys(f).forEach(function (k) { vals[k] = f[k]; });
    var patchData = 0;
    (inst.patches || []).forEach(function (p) { patchData += (p.data || []).length; });
    var corr = Array.isArray(inst.corridor) ? inst.corridor : [];
    var nX = corr.filter(function (c) { return c[2] === "X"; }).length;
    vals.loaded = true;
    vals.d = inst.d;
    vals.N = inst.N;
    vals.letters = inst.letters;
    vals.targets = (inst.patches || []).map(function (p) { return str(p.name) + "：" + str(p.target); }).join("，");
    vals.n_patch_data = patchData;
    vals.n_corridor = corr.length;
    vals.n_data = patchData + corr.length;
    vals.n_corridor_X = nX;
    vals.n_corridor_Z = corr.length - nX;
    vals.n_aux = (inst.aux || []).length;
    vals.n_checks = (inst.checks || []).length;
    vals.notes = Array.isArray(f.notes) ? f.notes.map(str) : [];
    renderFactList(labelled(vals));
  }

  // Legend: labels.legend = [[kind, text], ...] in the order to show; without it
  // every kind is listed under its raw name.
  // The legend block remembers whether it was open (open the first time).
  (function () {
    var st = null;
    try { st = localStorage.getItem(LS_LEGEND); } catch (e) { /* storage blocked */ }
    if (st === "0") legendBox.removeAttribute("open");
    else legendBox.setAttribute("open", "");
    legendBox.addEventListener("toggle", function () {
      try { localStorage.setItem(LS_LEGEND, legendBox.open ? "1" : "0"); } catch (e) { /* storage blocked */ }
    });
  })();

  function buildLegend() {
    var ul = document.getElementById("tr-legend");
    clear(ul);
    var items = L.legend ? L.legend : LEGEND_KINDS.map(function (k) { return [k, k]; });
    items.forEach(function (it) {
      if (!Array.isArray(it) || LEGEND_KINDS.indexOf(it[0]) < 0) return;
      var li = document.createElement("li");
      li.setAttribute("data-kind", it[0]);
      li.appendChild(F.swatch(it[0]));
      var span = document.createElement("span");
      span.textContent = str(it[1]);
      li.appendChild(span);
      ul.appendChild(li);
    });
  }
})();
