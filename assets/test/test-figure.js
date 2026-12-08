/*
 * Construction figure for /test/: an inline SVG built with DOM calls from one
 * instance (patch boxes, path points, coloured sites, checks, extra points).
 * Every string from the data is set with textContent / setAttribute only.
 *
 * Text sizes are kept in screen pixels: patch labels stay at about 15 px at any
 * zoom, and the small basis / corner letters are drawn only when they would be
 * at least 9 px on screen (otherwise the colour alone carries the information).
 * Markers that must be seen at a glance (a site in the less common colour,
 * a site flagged in the data) have a minimum on-screen size.
 *
 * TestFigure.create(container) -> fig
 *   fig.draw(inst, opts)  opts = { origChecks, aux, inputOnly, patchLabel }
 *     patchLabel: template with {name} and {target} (default "{name} {target}")
 *   fig.fit(), fig.zoom(factor), fig.scale() (screen px per data unit)
 */
(function () {
  "use strict";

  var NS = "http://www.w3.org/2000/svg";
  // X red, Z blue: the usual convention of surface-code figures (light fills,
  // dark accents for letters and outlines); mixed checks light purple. Nothing
  // else in the figure is red or blue: the odd-basis marker is an amber ring
  // with a black edge, data points are black, extra points white with a black
  // outline. Shape cues (letters, dashes, half-discs, rings) stay as before.
  var COL = {
    X: { fill: "#FF9999", stroke: "#CC0000" },
    Z: { fill: "#99CCFF", stroke: "#003366" },
    M: { fill: "#E1D5E7", stroke: "#9673A6" }
  };
  var CHECK_OPACITY = 0.9;  // nearly opaque, so overlapping checks still show
  var RULE = "#82b366";   // highlight green (the CircLS paper convention): a check the grader does not allow
  var ODD = "#E69F00", ODD_EDGE = "#000000";

  var LABEL_PX = 15;        // patch labels, on screen
  var MIN_LETTER_PX = 9;    // smaller letters are not drawn
  var BASIS_U = 0.6;        // basis letter size, data units
  var CORNER_U = 0.42;      // corner letter size of mixed checks, data units
  var SITE_R = 0.46;        // site circle radius, data units
  var FIT_PAD_PX = 36;

  function el(name, attrs, parent) {
    var e = document.createElementNS(NS, name);
    if (attrs) for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) e.setAttribute(k, String(attrs[k]));
    if (parent) parent.appendChild(e);
    return e;
  }

  function patchLabel(tpl, p) {
    tpl = typeof tpl === "string" && tpl ? tpl : "{name} {target}";
    return tpl.replace(/\{(name|target)\}/g, function (m, f) {
      var v = p[f];
      return v === null || v === undefined ? "" : String(v);
    });
  }

  function txt(parent, x, y, s, attrs) {
    var t = el("text", attrs, parent);
    t.setAttribute("x", fmt(x));
    t.setAttribute("y", fmt(y));
    t.textContent = s;
    return t;
  }

  function key(x, y) { return x + "," + y; }
  function num(v) { return typeof v === "number" && isFinite(v) ? v : 0; }

  // Data uses x to the right and y upwards (as in the matplotlib drawings); SVG y goes down.
  function X(p) { return num(p[0]); }
  function Y(p) { return -num(p[1]); }

  function fmt(v) { return Math.round(v * 1000) / 1000; }

  function polyPoints(pts) {
    return pts.map(function (p) { return fmt(p[0]) + "," + fmt(p[1]); }).join(" ");
  }

  function centroid(pts) {
    var cx = 0, cy = 0;
    pts.forEach(function (p) { cx += p[0]; cy += p[1]; });
    return [cx / pts.length, cy / pts.length];
  }

  function sortByAngle(pts) {
    var c = centroid(pts);
    return pts.slice().sort(function (a, b) {
      return Math.atan2(a[1] - c[1], a[0] - c[0]) - Math.atan2(b[1] - c[1], b[0] - c[0]);
    });
  }

  // Shape of a check over SVG points; weight-2 checks become a half-disc lobe on the
  // side away from the data (or a lens when long), weight 1 a small disc.
  // Returns { node, inner: [x, y] } where `inner` is a point well inside the shape.
  function checkShape(g, pts, occupied, attrs) {
    if (pts.length === 1) {
      attrs.cx = fmt(pts[0][0]); attrs.cy = fmt(pts[0][1]); attrs.r = 0.9;
      return { node: el("circle", attrs, g), inner: [pts[0][0], pts[0][1] - 0.5] };
    }
    if (pts.length === 2) {
      var a = pts[0], b = pts[1];
      var mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      var dx = b[0] - a[0], dy = b[1] - a[1];
      var len = Math.sqrt(dx * dx + dy * dy) || 1;
      var nx = -dy / len, ny = dx / len;
      var r = len / 2;
      var sweep;
      if (len <= 2.01) {
        // Bulge towards the emptier side.
        var s1 = occupied(a[0] + 2 * nx, a[1] + 2 * ny) + occupied(b[0] + 2 * nx, b[1] + 2 * ny);
        var s2 = occupied(a[0] - 2 * nx, a[1] - 2 * ny) + occupied(b[0] - 2 * nx, b[1] - 2 * ny);
        var dir = s1 <= s2 ? 1 : -1;
        // Arc from a to b through the apex (m + dir * n * r): pick the sweep flag by
        // which side of a->b the apex lies on (SVG y points down).
        var px = mx + dir * nx * r, py = my + dir * ny * r;
        sweep = ((b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0])) > 0 ? 0 : 1;
        attrs.d = "M" + fmt(a[0]) + "," + fmt(a[1]) + " A" + fmt(r) + "," + fmt(r) + " 0 0 " + sweep + " " +
          fmt(b[0]) + "," + fmt(b[1]) + " Z";
        return { node: el("path", attrs, g), inner: [mx + dir * nx * r * 0.55, my + dir * ny * r * 0.55] };
      }
      // Long pair: a lens between the two sites.
      var rr = len * 0.75;
      attrs.d = "M" + fmt(a[0]) + "," + fmt(a[1]) + " A" + fmt(rr) + "," + fmt(rr) + " 0 0 1 " + fmt(b[0]) + "," + fmt(b[1]) +
        " A" + fmt(rr) + "," + fmt(rr) + " 0 0 1 " + fmt(a[0]) + "," + fmt(a[1]) + " Z";
      return { node: el("path", attrs, g), inner: [mx, my] };
    }
    attrs.points = polyPoints(sortByAngle(pts));
    return { node: el("polygon", attrs, g), inner: centroid(pts) };
  }

  function create(container) {
    var svg = el("svg", { "class": "tf-svg", role: "img", "aria-label": "构造图" });
    container.appendChild(svg);
    var root = el("g", null, svg);
    var view = { x: 0, y: 0, w: 10, h: 10 };
    var bounds = { x: 0, y: 0, w: 10, h: 10 };
    // Zoom-dependent parts of the current drawing (set by draw()).
    var live = null;
    var rafPending = false;

    function size() {
      var r = svg.getBoundingClientRect();
      return { w: Math.max(1, r.width), h: Math.max(1, r.height), left: r.left, top: r.top };
    }

    // Screen pixels per data unit (the view keeps the element's aspect).
    function scale() { return size().w / view.w; }

    function apply() {
      svg.setAttribute("viewBox", fmt(view.x) + " " + fmt(view.y) + " " + fmt(view.w) + " " + fmt(view.h));
      if (!rafPending) {
        rafPending = true;
        window.requestAnimationFrame(function () { rafPending = false; relabel(); });
      }
    }

    function fit() {
      var s = size();
      var aw = Math.max(40, s.w - 2 * FIT_PAD_PX), ah = Math.max(40, s.h - 2 * FIT_PAD_PX);
      var upp = Math.max(bounds.w / aw, bounds.h / ah);   // data units per pixel
      view.w = s.w * upp; view.h = s.h * upp;
      view.x = bounds.x - (view.w - bounds.w) / 2;
      view.y = bounds.y - (view.h - bounds.h) / 2;
      apply();
      relabel();
    }

    function zoomAt(factor, cx, cy) {
      var s = size();
      var px = view.x + (cx - s.left) / s.w * view.w;
      var py = view.y + (cy - s.top) / s.h * view.h;
      var maxW = Math.max(bounds.w, bounds.h) * 6 + 20, minW = 4;
      var nw = Math.min(maxW, Math.max(minW, view.w / factor));
      var f = view.w / nw;
      view.x = px - (px - view.x) / f;
      view.y = py - (py - view.y) / f;
      view.w = nw; view.h = view.h / f;
      apply();
    }

    function zoom(factor) {
      var s = size();
      zoomAt(factor, s.left + s.w / 2, s.top + s.h / 2);
      relabel();
    }

    function panBy(dxPx, dyPx) {
      var s = size();
      view.x -= dxPx / s.w * view.w;
      view.y -= dyPx / s.h * view.h;
      apply();
    }

    // Re-evaluates every size that is defined in screen pixels.
    function relabel() {
      if (!live) return;
      var k = scale();
      var showBasis = BASIS_U * k >= MIN_LETTER_PX;
      var showCorner = CORNER_U * k >= MIN_LETTER_PX;
      live.gBasis.setAttribute("display", showBasis ? "inline" : "none");
      live.gDots.setAttribute("display", showBasis ? "none" : "inline");
      live.gCorner.setAttribute("display", showCorner ? "inline" : "none");
      svg.setAttribute("data-letters", (showBasis ? "b" : "") + (showCorner ? "c" : ""));

      // Markers with a minimum on-screen size.
      var rOdd = Math.max(0.72, 4.5 / k), wOdd = Math.max(0.16, 2.2 / k);
      live.odd.forEach(function (c) { c.setAttribute("r", fmt(rOdd)); c.setAttribute("stroke-width", fmt(wOdd)); });
      live.oddEdge.forEach(function (c) { c.setAttribute("r", fmt(rOdd)); c.setAttribute("stroke-width", fmt(wOdd + Math.max(0.08, 1.4 / k))); });
      var rFix = Math.max(0.95, rOdd + 2.2 / k), wFix = Math.max(0.09, 1.2 / k);
      live.fixed.forEach(function (c) {
        c.setAttribute("r", fmt(rFix)); c.setAttribute("stroke-width", fmt(wFix));
        c.setAttribute("stroke-dasharray", fmt(3 / k) + " " + fmt(2 / k));
      });

      // Patch labels: fixed screen size, re-placed for the new size.
      var fu = LABEL_PX / k;
      live.gLbl.setAttribute("font-size", fmt(fu));
      live.gLbl.setAttribute("stroke-width", fmt(3.5 / k));
      live.labels.forEach(function (L) {
        var lp = live.placeLabel(L.text, L.box, fu);
        L.node.setAttribute("x", fmt(lp[0]));
        L.node.setAttribute("y", fmt(lp[1]));
        L.node.setAttribute("text-anchor", lp[2]);
      });
    }

    svg.addEventListener("wheel", function (e) {
      e.preventDefault();
      var f = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015));
      zoomAt(f, e.clientX, e.clientY);
    }, { passive: false });

    var pointers = {};
    var pinchDist = 0;
    function pts() { return Object.keys(pointers).map(function (k) { return pointers[k]; }); }
    svg.addEventListener("pointerdown", function (e) {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      svg.setPointerCapture(e.pointerId);
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      var p = pts();
      if (p.length === 2) pinchDist = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
      svg.classList.add("tf-dragging");
    });
    svg.addEventListener("pointermove", function (e) {
      var old = pointers[e.pointerId];
      if (!old) return;
      var p = pts();
      if (p.length === 1) {
        panBy(e.clientX - old.x, e.clientY - old.y);
        pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      } else if (p.length === 2) {
        pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
        p = pts();
        var d = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
        if (pinchDist > 0 && d > 0) zoomAt(d / pinchDist, (p[0].x + p[1].x) / 2, (p[0].y + p[1].y) / 2);
        pinchDist = d;
      }
    });
    function up(e) {
      delete pointers[e.pointerId];
      pinchDist = 0;
      if (!pts().length) svg.classList.remove("tf-dragging");
    }
    svg.addEventListener("pointerup", up);
    svg.addEventListener("pointercancel", up);

    function draw(inst, opts) {
      opts = opts || {};
      while (root.firstChild) root.removeChild(root.firstChild);
      live = null;
      var patches = Array.isArray(inst.patches) ? inst.patches : [];
      var corridor = Array.isArray(inst.corridor) ? inst.corridor : [];
      var checks = Array.isArray(inst.checks) ? inst.checks : [];
      var path = Array.isArray(inst.path) ? inst.path : [];
      var aux = Array.isArray(inst.aux) ? inst.aux : [];

      var dataSet = {};
      var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      function grow(x, y) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
      patches.forEach(function (p) {
        (p.data || []).forEach(function (q) { dataSet[key(X(q), Y(q))] = 1; grow(X(q), Y(q)); });
      });
      var corrSet = {};
      corridor.forEach(function (c) { corrSet[key(X(c), Y(c))] = c; grow(X(c), Y(c)); });
      path.forEach(function (q) { grow(X(q), Y(q)); });
      if (opts.aux && !opts.inputOnly) aux.forEach(function (q) { grow(X(q), Y(q)); });
      if (!isFinite(minX)) { minX = minY = 0; maxX = maxY = 10; }
      bounds = { x: minX - 1.6, y: minY - 1.6, w: maxX - minX + 3.2, h: maxY - minY + 3.2 };

      var allSites = [];
      Object.keys(dataSet).concat(Object.keys(corrSet)).forEach(function (k) {
        var p = k.split(","); allSites.push([Number(p[0]), Number(p[1])]);
      });
      path.forEach(function (q) { allSites.push([X(q), Y(q)]); });

      // Puts a patch label above, below, left or right of its box, wherever it
      // covers the fewest qubits. `fu` is the font size in data units.
      // Returns [x, y, text-anchor].
      function placeLabel(label, box, fu) {
        var x0 = box[0], y0 = box[1], x1 = box[2], y1 = box[3];
        var w = label.length * fu * 0.68, h = fu * 1.1, gap = 0.25 + 0.6 * fu;
        var cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
        var cands = [
          [cx, y0 - gap, "middle", cx - w / 2, cx + w / 2],
          [cx, y1 + gap, "middle", cx - w / 2, cx + w / 2],
          [x0 - 0.3, cy, "end", x0 - 0.3 - w, x0 - 0.3],
          [x1 + 0.3, cy, "start", x1 + 0.3, x1 + 0.3 + w]
        ];
        var best = cands[0], bestN = Infinity;
        cands.forEach(function (c) {
          var n = 0;
          allSites.forEach(function (p) { if (p[0] > c[3] - 0.4 && p[0] < c[4] + 0.4 && Math.abs(p[1] - c[1]) < h / 2 + 0.4) n++; });
          if (n < bestN) { bestN = n; best = c; }
        });
        return best;
      }

      function occupied(x, y) {
        var k = key(Math.round(x), Math.round(y));
        return dataSet[k] || (!opts.inputOnly && corrSet[k]) ? 1 : 0;
      }

      var gPatch = el("g", { "class": "tf-patches" }, root);
      // outlines of the earlier checks and the unused path points lie above the
      // (nearly opaque) faces, so that they stay visible where a face covers them
      var gChk = el("g", { "class": "tf-checks" }, root);
      var gOrig = el("g", { "class": "tf-orig" }, root);
      var gPath = el("g", { "class": "tf-path" }, root);
      var gAux = el("g", { "class": "tf-aux" }, root);
      var gQ = el("g", { "class": "tf-qubits" }, root);
      var gMark = el("g", { "class": "tf-marks" }, root);
      var gDots = el("g", { "class": "tf-dots" }, root);
      var gBasis = el("g", { "class": "tf-basis-g", "font-size": BASIS_U }, root);
      var gCorner = el("g", { "class": "tf-corner-g", "font-size": CORNER_U }, root);
      var gLbl = el("g", { "class": "tf-labels" }, root);
      var labels = [], odd = [], oddEdge = [], fixed = [];

      function sig(c) {
        var f = function (l) { return (l || []).map(function (q) { return num(q[0]) + ":" + num(q[1]); }).sort().join(";"); };
        return "X" + f(c.X) + "|Z" + f(c.Z);
      }

      // Patch boxes with name and target letter.
      var origSig = {};
      patches.forEach(function (p) {
        var ds = p.data || [];
        if (!ds.length) return;
        var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        ds.forEach(function (q) {
          x0 = Math.min(x0, X(q)); x1 = Math.max(x1, X(q));
          y0 = Math.min(y0, Y(q)); y1 = Math.max(y1, Y(q));
        });
        el("rect", { x: x0 - 1.2, y: y0 - 1.2, width: x1 - x0 + 2.4, height: y1 - y0 + 2.4, rx: 0.6,
          fill: "#E4E4E4", stroke: "#8A8A8A", "stroke-width": 0.12 }, gPatch);
        var label = patchLabel(opts.patchLabel, p);
        var node = txt(gLbl, (x0 + x1) / 2, y0 - 2, label, { "class": "tf-plabel", "text-anchor": "middle", "dominant-baseline": "central" });
        labels.push({ node: node, text: label, box: [x0 - 1.2, y0 - 1.2, x1 + 1.2, y1 + 1.2] });
        (p.checks || []).forEach(function (c) {
          var all = (c.X || []).concat(c.Z || []);
          origSig[sig(c)] = 1;
          if (!opts.origChecks && !opts.inputOnly) return;
          var col = (c.X || []).length && (c.Z || []).length ? COL.M : (c.X || []).length ? COL.X : COL.Z;
          checkShape(gOrig, all.map(function (q) { return [X(q), Y(q)]; }), occupied, {
            fill: opts.inputOnly ? col.fill : "none", "fill-opacity": opts.inputOnly ? 0.35 : 0,
            stroke: col.stroke, "stroke-width": 0.14, "stroke-dasharray": opts.inputOnly ? "none" : "0.4 0.3"
          });
        });
      });

      // Path points without a coloured site: faint.
      path.forEach(function (q) {
        var k = key(X(q), Y(q));
        if (!opts.inputOnly && corrSet[k]) return;
        el("circle", { cx: X(q), cy: Y(q), r: opts.inputOnly ? 0.42 : 0.3, fill: "none",
          stroke: opts.inputOnly ? "#555555" : "#BBBBBB", "stroke-width": 0.1,
          "stroke-dasharray": opts.inputOnly ? "none" : "0.25 0.2", "class": "tf-unused" }, gPath);
      });

      if (!opts.inputOnly) {
        // Checks.
        checks.forEach(function (c) {
          var xs = c.X || [], zs = c.Z || [];
          var all = xs.concat(zs);
          if (!all.length) return;
          var pts = all.map(function (q) { return [X(q), Y(q)]; });
          var kind = xs.length && zs.length ? "M" : xs.length ? "X" : "Z";
          var x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
          pts.forEach(function (p) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); });
          var long = Math.max(x1 - x0, y1 - y0) > 2.01;
          var isNew = !origSig[sig(c)];
          // dedupe identical points (one point may be listed in both X and Z)
          var seen = {}, upts = [];
          pts.forEach(function (p) { var k = key(p[0], p[1]); if (!seen[k]) { seen[k] = 1; upts.push(p); } });
          // a check the grader does not allow: more than 4 qubits, or qubits more than 4 apart in x or y
          var rule = upts.length > 4 || x1 - x0 > 4.01 || y1 - y0 > 4.01;
          var shape = checkShape(gChk, upts, occupied, {
            fill: COL[kind].fill, "fill-opacity": CHECK_OPACITY,
            stroke: rule ? RULE : long ? "#000000" : COL[kind].stroke,
            "stroke-width": rule ? 0.36 : long ? 0.22 : isNew ? 0.14 : 0.07,
            "stroke-dasharray": rule ? "none" : long ? "0.6 0.35" : "none",
            "class": "tf-check tf-check--" + kind + (long ? " tf-long" : "") + (rule ? " tf-rule" : "")
          });
          if (kind === "M") {
            // Corner letters sit between the site circle and the inside of the shape.
            var c0 = shape.inner;
            var xk = {}, zk = {};
            xs.forEach(function (q) { xk[key(X(q), Y(q))] = 1; });
            zs.forEach(function (q) { zk[key(X(q), Y(q))] = 1; });
            upts.forEach(function (p) {
              var k = key(p[0], p[1]);
              var letter = xk[k] && zk[k] ? "Y" : xk[k] ? "X" : "Z";
              var dx = c0[0] - p[0], dy = c0[1] - p[1];
              var dist = Math.sqrt(dx * dx + dy * dy) || 1;
              var t = Math.min(0.88, 0.8 * dist) / dist;
              txt(gCorner, p[0] + dx * t, p[1] + dy * t, letter, { "class": "tf-corner tf-corner--" + letter, "text-anchor": "middle", "dominant-baseline": "central" });
            });
          }
          shape.node.setAttribute("data-w", String(upts.length));
        });

        if (opts.aux) {
          aux.forEach(function (q) {
            el("circle", { cx: X(q), cy: Y(q), r: 0.22, fill: "#FFFFFF", stroke: "#000000", "stroke-width": 0.08 }, gAux);
          });
        }
      }

      // Patch data qubits.
      patches.forEach(function (p) {
        (p.data || []).forEach(function (q) {
          el("circle", { cx: X(q), cy: Y(q), r: 0.26, fill: "#000000" }, gQ);
        });
      });

      // Coloured sites: a coloured dot when letters are too small,
      // a white circle with the letter otherwise.
      if (!opts.inputOnly) {
        var nX = 0, nZ = 0;
        corridor.forEach(function (c) { if (c[2] === "X") nX++; else nZ++; });
        var major = nX >= nZ ? "X" : "Z";
        corridor.forEach(function (c) {
          var b = c[2] === "X" ? "X" : "Z";
          var cx = X(c), cy = Y(c);
          if (b !== major) {
            oddEdge.push(el("circle", { cx: cx, cy: cy, r: 0.72, fill: "none", stroke: ODD_EDGE, "stroke-width": 0.3, "class": "tf-odd-edge" }, gMark));
            odd.push(el("circle", { cx: cx, cy: cy, r: 0.72, fill: "none", stroke: ODD, "stroke-width": 0.2, "class": "tf-odd" }, gMark));
          }
          if (num(c[3]) & 2) {
            fixed.push(el("circle", { cx: cx, cy: cy, r: 0.95, fill: "none", stroke: "#000000", "stroke-width": 0.09,
              "class": "tf-fixed" }, gMark));
          }
          el("circle", { cx: cx, cy: cy, r: SITE_R, fill: COL[b].stroke, stroke: "#FFFFFF", "stroke-width": 0.1,
            "class": "tf-site tf-site--" + b }, gDots);
          el("circle", { cx: cx, cy: cy, r: SITE_R, fill: "#FFFFFF", stroke: COL[b].stroke, "stroke-width": 0.16 }, gBasis);
          txt(gBasis, cx, cy, b, { "class": "tf-basis tf-basis--" + b, "text-anchor": "middle", "dominant-baseline": "central" });
        });
      }
      live = { gBasis: gBasis, gDots: gDots, gCorner: gCorner, gLbl: gLbl, labels: labels, odd: odd, oddEdge: oddEdge, fixed: fixed,
        placeLabel: placeLabel };
      fit();
    }

    return { svg: svg, draw: draw, fit: fit, zoom: zoom, scale: scale };
  }

  // Small legend swatch (an SVG of 28x18 px).
  function swatch(kind) {
    var s = el("svg", { width: 28, height: 18, viewBox: "0 0 28 18", "aria-hidden": "true" });
    if (kind === "X" || kind === "Z" || kind === "M") {
      el("rect", { x: 3, y: 2, width: 22, height: 14, fill: COL[kind].fill, "fill-opacity": CHECK_OPACITY, stroke: COL[kind].stroke, "stroke-width": 1 }, s);
      if (kind === "M") { txt(s, 9, 10, "X", { "class": "tf-sw-letter tf-sw-letter--X", "text-anchor": "middle", "dominant-baseline": "central" });
        txt(s, 19, 10, "Z", { "class": "tf-sw-letter tf-sw-letter--Z", "text-anchor": "middle", "dominant-baseline": "central" }); }
    } else if (kind === "w2") {
      el("path", { d: "M4,14 A10,10 0 0 1 24,14 Z", fill: COL.Z.fill, "fill-opacity": CHECK_OPACITY, stroke: COL.Z.stroke, "stroke-width": 1 }, s);
    } else if (kind === "rule") {
      el("rect", { x: 3, y: 2, width: 22, height: 14, fill: COL.X.fill, "fill-opacity": CHECK_OPACITY, stroke: RULE, "stroke-width": 2.8 }, s);
    } else if (kind === "long") {
      el("rect", { x: 3, y: 2, width: 22, height: 14, fill: COL.X.fill, "fill-opacity": CHECK_OPACITY, stroke: "#000", "stroke-width": 1.6, "stroke-dasharray": "4 2.5" }, s);
    } else if (kind === "data") {
      el("circle", { cx: 14, cy: 9, r: 3.5, fill: "#000" }, s);
    } else if (kind === "bX" || kind === "bZ") {
      var b = kind === "bX" ? "X" : "Z";
      el("circle", { cx: 8, cy: 9, r: 5, fill: COL[b].stroke, stroke: "#fff", "stroke-width": 1 }, s);
      el("circle", { cx: 21, cy: 9, r: 6.5, fill: "#fff", stroke: COL[b].stroke, "stroke-width": 1.4 }, s);
      txt(s, 21, 9.5, b, { "class": "tf-sw-letter tf-sw-letter--" + b, "text-anchor": "middle", "dominant-baseline": "central" });
    } else if (kind === "odd") {
      el("circle", { cx: 14, cy: 9, r: 7.2, fill: "none", stroke: ODD_EDGE, "stroke-width": 3.6 }, s);
      el("circle", { cx: 14, cy: 9, r: 7.2, fill: "none", stroke: ODD, "stroke-width": 2.2 }, s);
      el("circle", { cx: 14, cy: 9, r: 4, fill: COL.Z.stroke, stroke: "#fff", "stroke-width": 0.8 }, s);
    } else if (kind === "fixed") {
      el("circle", { cx: 14, cy: 9, r: 8.2, fill: "none", stroke: "#000", "stroke-width": 1, "stroke-dasharray": "2.5 1.5" }, s);
      el("circle", { cx: 14, cy: 9, r: 4, fill: COL.X.stroke, stroke: "#fff", "stroke-width": 0.8 }, s);
    } else if (kind === "unused") {
      el("circle", { cx: 14, cy: 9, r: 3.5, fill: "none", stroke: "#999", "stroke-width": 1, "stroke-dasharray": "2 1.5" }, s);
    } else if (kind === "aux") {
      el("circle", { cx: 14, cy: 9, r: 3.6, fill: "#fff", stroke: "#000", "stroke-width": 1.2 }, s);
    } else if (kind === "patch") {
      el("rect", { x: 2, y: 2, width: 24, height: 14, rx: 2, fill: "#E4E4E4", stroke: "#8A8A8A", "stroke-width": 1 }, s);
    } else if (kind === "orig") {
      el("rect", { x: 3, y: 2, width: 22, height: 14, fill: "none", stroke: COL.X.stroke, "stroke-width": 1.2, "stroke-dasharray": "3 2" }, s);
    }
    return s;
  }

  window.TestFigure = { create: create, swatch: swatch };
})();
