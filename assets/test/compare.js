/*
 * /test/<name>/ — two constructions of the same instance side by side (view only).
 *
 * Same lock as /test/ (the vault of /plan/ opens the private repository). The data
 * lives in the private repository, branch review-data, in the directory named by
 * data-prefix on #test-app (see test-github.js):
 *   index.json            { labels, instances: [{ key, no, d, N, letters, cls, same, note }] }
 *   ref/<key>.json        the left figure
 *   <name>/<key>.json     the right figure; <name> is data-who on #test-app
 * Each figure file has the fields test-figure.js draws and a ready line of text
 * ("stat"). Every display text comes from index.json "labels"; this public file
 * names nothing of the data. Nothing is written anywhere.
 */
(function () {
  "use strict";

  var C = window.PlanCrypto;
  var G = window.PlanGitHub;
  var R = window.PlanRemember;
  var T = window.TestGitHub;
  var F = window.TestFigure;

  var PREFETCH = 2;
  var LS_LEGEND = "tr-legend-open";
  var LEGEND_KINDS = ["patch", "data", "bX", "bZ", "odd", "fixed", "X", "Z", "M", "w2", "long", "rule", "unused", "orig", "aux"];

  var app = document.getElementById("test-app");
  var WHO = app.getAttribute("data-who") || "";
  var lockForm = document.getElementById("pq-lock");
  var pwInput = document.getElementById("pq-password");
  var unlockBtn = document.getElementById("pq-unlock");
  var lockMsg = document.getElementById("pq-lock-msg");
  var rememberBox = document.getElementById("pq-remember");
  var board = document.getElementById("tr-board");
  var msgEl = document.getElementById("tr-msg");
  var posEl = document.getElementById("cp-pos");
  var idxEl = document.getElementById("cp-idx");
  var keyEl = document.getElementById("cp-key");
  var summaryEl = document.getElementById("cp-summary");
  var noteEl = document.getElementById("cp-note");
  var fD = document.getElementById("cp-f-d");
  var fN = document.getElementById("cp-f-n");
  var fCls = document.getElementById("cp-f-cls");
  var fSame = document.getElementById("cp-f-same");
  var oOrig = document.getElementById("cp-o-orig");
  var oAux = document.getElementById("cp-o-aux");
  var jumpInput = document.getElementById("cp-jump");
  var legendBox = document.getElementById("tr-legend-box");
  var SIDES = [
    { dir: "ref", box: document.getElementById("cp-fig-a"), title: document.getElementById("cp-title-a"),
      stat: document.getElementById("cp-stat-a"), msg: document.getElementById("cp-msg-a"), fig: null },
    { dir: WHO, box: document.getElementById("cp-fig-b"), title: document.getElementById("cp-title-b"),
      stat: document.getElementById("cp-stat-b"), msg: document.getElementById("cp-msg-b"), fig: null }
  ];

  // { cfg, index: [rows], byKey, cache: { "dir/key": Promise }, current }
  var state = null;
  var unlocking = false;
  var L = emptyLabels();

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
  if (!/^[a-z0-9_]{1,40}$/.test(WHO)) {
    lockMsg.textContent = "页面配置有误。";
    unlockBtn.disabled = true;
    return;
  }

  /* ---------- helpers ---------- */

  function pad2(n) { return ("0" + n).slice(-2); }
  function str(v) { return v === null || v === undefined ? "" : String(v); }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function validKey(k) { return typeof k === "string" && /^[A-Za-z0-9_.-]{1,100}$/.test(k); }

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

  function describe(e) {
    if (e instanceof G.GitHubError) {
      if (e.kind === "noaccess") return "令牌没有读取数据的权限（需要该仓库的 Contents 权限），或数据分支 " + T.BRANCH + " 不存在。";
      if (e.kind === "missing") return "数据里缺少文件：" + str(e.message);
      if (e.kind === "auth") return "GitHub 令牌无效或已过期。请在 /plan/ 页面的设置里更新令牌，然后重新打开这个页面。";
    }
    return G.describe(e);
  }

  function emptyLabels() {
    return { cls: {}, ui: {}, same: {}, titles: {}, summary: "", legend: null };
  }

  function readLabels(lab) {
    var out = emptyLabels();
    lab = lab && typeof lab === "object" ? lab : {};
    ["cls", "ui", "same", "titles"].forEach(function (k) {
      out[k] = lab[k] && typeof lab[k] === "object" && !Array.isArray(lab[k]) ? lab[k] : {};
    });
    out.summary = typeof lab.summary === "string" ? lab.summary : "";
    out.legend = Array.isArray(lab.legend) ? lab.legend : null;
    return out;
  }

  function lab(map, v) {
    var t = map && Object.prototype.hasOwnProperty.call(map, v) ? map[v] : null;
    return typeof t === "string" ? t : str(v);
  }

  function uiText(name, fallback) {
    var t = L.ui[name];
    return typeof t === "string" && t ? t : fallback;
  }

  function sameOf(r) {
    var s = r && r.same && typeof r.same === "object" ? r.same[WHO] : null;
    return typeof s === "string" ? s : "";
  }

  /* ---------- unlocking (as on /test/) ---------- */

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
  async function openSession(vault, vaultKey) {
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
    L = readLabels(idx.labels);
    var rows = idx.instances.filter(function (r) { return r && validKey(r.key); });
    var byKey = {};
    rows.forEach(function (r) { byKey[r.key] = r; });
    state = { cfg: cfg, index: rows, byKey: byKey, cache: {}, current: null, drawn: null };
    pwInput.value = "";
    setLockMsg("");
    lockForm.hidden = true;
    board.hidden = false;
    document.getElementById("cp-f-same-t").textContent = uiText("filter_same", "对比");
    document.getElementById("cp-o-orig-t").textContent = uiText("opt_orig", "叠加层 A");
    document.getElementById("cp-o-aux-t").textContent = uiText("opt_aux", "叠加层 B");
    SIDES.forEach(function (s) {
      s.title.textContent = lab(L.titles, s.dir);
      if (!s.fig) s.fig = F.create(s.box);
    });
    buildFilters();
    buildLegend();
    var first = keyFromHash();
    show(first && byKey[first] ? first : (rows[0] || {}).key || null);
    return { vaultKey: vaultKey };
  }

  function describeOpenError(r) {
    if (r.error === "badpw") return "密码错误。";
    if (r.error === "nodata") return "分支 " + T.BRANCH + " 上还没有 " + T.PREFIX + "index.json（数据还没上传）。";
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
        setLockMsg("加密的令牌文件还没有设置好，暂时无法打开数据。", true);
        return;
      }
      var vaultKey = await C.keyFor(password, vault);
      var r = await openSession(vault, vaultKey);
      if (r.error) {
        if (r.error !== "busy") setLockMsg(describeOpenError(r), true);
        return;
      }
      var note = "已载入 " + state.index.length + " 个实例";
      if (rememberBox.checked) {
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
        var r = await openSession(vault, rec.vaultKey);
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
    state = null;
    L = emptyLabels();
    SIDES.forEach(function (s) {
      if (s.fig) s.fig.draw({}, {});
      s.title.textContent = "";
      s.stat.textContent = "";
      s.msg.textContent = "";
    });
    keyEl.textContent = "";
    summaryEl.textContent = "";
    noteEl.textContent = "";
    posEl.textContent = "";
    idxEl.textContent = "";
    board.hidden = true;
    lockForm.hidden = false;
    setMsg("");
    pwInput.focus();
  }

  document.getElementById("tr-lock-btn").addEventListener("click", async function () {
    this.disabled = true;
    await R.clear();
    this.disabled = false;
    lock();
  });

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

  function uniq(get) {
    var seen = {}, out = [];
    state.index.forEach(function (r) {
      var v = get(r);
      if (v === undefined || v === null || v === "" || seen[v]) return;
      seen[v] = 1;
      out.push(v);
    });
    return out.sort(function (a, b) { return typeof a === "number" ? a - b : String(a) < String(b) ? -1 : 1; });
  }

  function buildFilters() {
    fillSelect(fD, uniq(function (r) { return r.d; }));
    fillSelect(fN, uniq(function (r) { return r.N; }));
    fillSelect(fCls, uniq(function (r) { return r.cls; }), function (v) { return lab(L.cls, v); });
    fillSelect(fSame, uniq(sameOf), function (v) { return lab(L.same, v); });
  }

  function matches(r) {
    if (fD.value && String(r.d) !== fD.value) return false;
    if (fN.value && String(r.N) !== fN.value) return false;
    if (fCls.value && String(r.cls) !== fCls.value) return false;
    if (fSame.value && sameOf(r) !== fSame.value) return false;
    return true;
  }

  function filtered() { return state.index.filter(matches); }

  function step(delta) {
    var list = filtered();
    if (!list.length) return;
    var i = list.indexOf(state.byKey[state.current]);
    if (i < 0) i = delta > 0 ? -1 : list.length;
    show(list[Math.min(list.length - 1, Math.max(0, i + delta))].key);
  }

  [fD, fN, fCls, fSame].forEach(function (sel) {
    sel.addEventListener("change", function () {
      if (!state) return;
      var list = filtered();
      if (list.length && list.indexOf(state.byKey[state.current]) < 0) show(list[0].key);
      else if (!list.length) show(null);
      else render();
      sel.blur();
    });
  });

  document.getElementById("cp-prev").addEventListener("click", function () { if (state) step(-1); });
  document.getElementById("cp-next").addEventListener("click", function () { if (state) step(1); });
  document.getElementById("cp-zoom-in").addEventListener("click", function () { SIDES.forEach(function (s) { if (s.fig) s.fig.zoom(1.5); }); });
  document.getElementById("cp-zoom-out").addEventListener("click", function () { SIDES.forEach(function (s) { if (s.fig) s.fig.zoom(1 / 1.5); }); });
  document.getElementById("cp-fit").addEventListener("click", function () { SIDES.forEach(function (s) { if (s.fig) s.fig.fit(); }); });
  [oOrig, oAux].forEach(function (box) {
    box.addEventListener("change", function () { if (state) draw(false); box.blur(); });
  });

  jumpInput.addEventListener("keydown", function (e) {
    if (e.key !== "Enter" || !state) return;
    e.preventDefault();
    var v = jumpInput.value.trim();
    if (!v) return;
    var list = filtered();
    var target = null;
    if (/^\d+$/.test(v)) {
      var n = parseInt(v, 10);
      if (n >= 1 && n <= list.length) target = list[n - 1].key;
    }
    if (!target && state.byKey[v]) target = v;
    if (!target) {
      var hit = state.index.filter(function (r) { return r.key.indexOf(v) >= 0; });
      if (hit.length === 1) target = hit[0].key;
    }
    if (target) { jumpInput.value = ""; jumpInput.blur(); show(target); }
    else setMsg("没有找到：" + v, true);
  });

  function isTextEntry(t) {
    if (!t || !t.tagName) return false;
    if (t.isContentEditable || t.tagName === "TEXTAREA" || t.tagName === "SELECT") return true;
    if (t.tagName !== "INPUT") return false;
    var type = (t.getAttribute("type") || "text").toLowerCase();
    return ["checkbox", "radio", "button", "submit", "reset", "range", "color", "file", "image"].indexOf(type) < 0;
  }

  document.addEventListener("keydown", function (e) {
    if (!state || board.hidden || e.ctrlKey || e.metaKey || e.altKey || isTextEntry(e.target)) return;
    if (e.key === "ArrowLeft") { step(-1); e.preventDefault(); }
    else if (e.key === "ArrowRight") { step(1); e.preventDefault(); }
  });

  // The instance on screen is kept in the address (#key), so the other page opens on the same one.
  function keyFromHash() {
    var h = decodeURIComponent((location.hash || "").replace(/^#/, ""));
    return validKey(h) ? h : null;
  }

  window.addEventListener("hashchange", function () {
    var k = keyFromHash();
    if (state && k && state.byKey[k] && k !== state.current) show(k);
  });

  /* ---------- loading and drawing ---------- */

  function fetchInst(dir, k) {
    var s = state;
    var name = dir + "/" + k + ".json";
    if (!s.cache[name]) {
      s.cache[name] = T.readData(s.cfg, name).then(function (d) {
        if (!d) throw new G.GitHubError("missing", 404, name);
        return d;
      });
      s.cache[name].catch(function () { if (state === s) delete s.cache[name]; });
    }
    return s.cache[name];
  }

  function show(k) {
    if (!state) return;
    state.current = k;
    setMsg("");
    render();
    draw(true);
    if (k) {
      try { history.replaceState(null, "", "#" + encodeURIComponent(k)); } catch (e) { /* ignore */ }
      var list = filtered();
      var i = list.indexOf(state.byKey[k]);
      for (var j = 1; j <= PREFETCH && i >= 0 && i + j < list.length; j++) {
        SIDES.forEach(function (s) { fetchInst(s.dir, list[i + j].key).catch(function () {}); });
      }
    }
    document.querySelectorAll("a.cp-who").forEach(function (a) {
      var base = a.getAttribute("data-base") || a.getAttribute("href").split("#")[0];
      a.setAttribute("data-base", base);
      a.setAttribute("href", k ? base + "#" + encodeURIComponent(k) : base);
      a.classList.toggle("cp-who--on", a.getAttribute("data-who") === WHO);
    });
  }

  function render() {
    var s = state;
    var list = filtered();
    var r = s.current ? s.byKey[s.current] : null;
    var i = r ? list.indexOf(r) : -1;
    posEl.textContent = "共 " + s.index.length + " 个实例" + (list.length !== s.index.length ? "，筛选后 " + list.length + " 个" : "");
    idxEl.textContent = r ? (i >= 0 ? "第 " + (i + 1) + " / " + list.length + " 个" : "不在筛选结果中") : "";
    keyEl.textContent = r ? r.key : "";
    summaryEl.textContent = r ? L.summary.replace(/\{(\w+)\}/g, function (m, f) {
      if (f === "cls") return lab(L.cls, r.cls);
      return str(r[f]);
    }) : "";
    var note = r && r.note && typeof r.note === "object" ? r.note[WHO] : "";
    noteEl.textContent = typeof note === "string" ? note : "";
    noteEl.className = "cp-note" + (r && sameOf(r) ? " cp-note--" + (sameOf(r) === "same" ? "same" : "diff") : "");
  }

  function draw(refit) {
    var s = state;
    var k = s.current;
    SIDES.forEach(function (side) {
      if (s.drawn !== k || !k) {
        side.fig.draw({}, {});
        side.stat.textContent = "";
      }
      if (!k) { side.msg.textContent = "没有符合筛选条件的实例。"; return; }
      side.msg.textContent = "正在载入…";
      fetchInst(side.dir, k).then(function (inst) {
        if (state !== s || s.current !== k) return;
        side.msg.textContent = "";
        side.stat.textContent = typeof inst.stat === "string" ? inst.stat : "";
        side.fig.draw(inst, { origChecks: oOrig.checked, aux: oAux.checked, inputOnly: false,
          patchLabel: typeof L.ui.patch_label === "string" ? L.ui.patch_label : "" });
        if (refit) side.fig.fit();
      }, function (e) {
        if (state !== s || s.current !== k) return;
        side.fig.draw({}, {});
        side.stat.textContent = "";
        side.msg.textContent = "载入失败：" + describe(e);
      });
    });
    s.drawn = k;
  }

  /* ---------- legend ---------- */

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
