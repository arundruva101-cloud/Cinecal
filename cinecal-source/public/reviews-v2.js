/* CineCal reviews v2: category playlists (Film / Series / Anime / Gaming), hero banner,
   genre chips, ranked lists, poster grid, and instant poster preloading. Loaded after genre-fix.js. */
(function () {
  "use strict";
  var TYPES = [["Film", "\uD83C\uDFAC"], ["Web Film", "\uD83C\uDF10"], ["Series", "\uD83D\uDCFA"], ["Anime", "\uD83C\uDF65"], ["Gaming", "\uD83C\uDFAE"]];
  var ALIAS = { film: "Film", movie: "Film", movies: "Film", "web film": "Web Film", webfilm: "Web Film", "web movie": "Web Film", "web-film": "Web Film", series: "Series", anime: "Anime", gaming: "Gaming", game: "Gaming", games: "Gaming" };
  var $q = function (s) { return document.querySelector(s); };

  function tagsOf(m) { return String(m.genre || "").split(",").map(function (s) { return s.trim(); }).filter(Boolean); }
  function typeOf(m) {
    var t = tagsOf(m);
    for (var i = 0; i < t.length; i++) if (ALIAS[t[i].toLowerCase()]) return ALIAS[t[i].toLowerCase()];
    return "Film";
  }
  function genresOf(m) { return tagsOf(m).filter(function (g) { return !ALIAS[g.toLowerCase()]; }); }
  function icon(t) { for (var i = 0; i < TYPES.length; i++) if (TYPES[i][0] === t) return TYPES[i][1]; return "\u2728"; }

  /* ---------- 1. Poster preloading: images are ready before anyone opens Reviews ---------- */
  var seen = {}, queue = [], active = 0, keep = [], KEY = "cinecal_poster_ids_v1";
  function pump() {
    while (active < 6 && queue.length) {
      (function (id) {
        active++;
        var i = new Image();
        i.decoding = "async";
        var next = function () { active--; pump(); };
        i.onload = i.onerror = next;
        i.src = "/poster/" + encodeURIComponent(id);
        keep.push(i);
      })(queue.shift());
    }
  }
  function preload(ids) {
    ids.forEach(function (id) { if (id && !seen[id]) { seen[id] = 1; queue.push(id); } });
    pump();
  }
  // Returning visitor: start fetching posters from the last visit right now, before the API even answers.
  try { preload(JSON.parse(localStorage.getItem(KEY) || "[]")); } catch (e) {}
  var lastSig = "";
  function warm() {
    if (typeof movies === "undefined" || !movies.length) return;
    var t = typeof iso === "function" ? iso(new Date()) : "";
    var ids = movies.slice().sort(function (a, b) {
      var ar = a.date <= t ? 0 : 1, br = b.date <= t ? 0 : 1;
      return ar - br || (ar ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date));
    }).map(function (m) { return m.poster; }).filter(Boolean);
    preload(ids);
    var sig = ids.join(",");
    if (sig !== lastSig) { lastSig = sig; try { localStorage.setItem(KEY, JSON.stringify(ids.slice(0, 120))); } catch (e) {} }
  }
  var baseRender = window.render;
  if (typeof baseRender === "function") {
    window.render = function () { var r = baseRender.apply(this, arguments); try { warm(); } catch (e) {} return r; };
  }
  try { warm(); } catch (e) {}

  /* ---------- 2. Type picker inside the Add review / Edit form ---------- */
  var formType = "Film";
  var tp = document.createElement("div");
  tp.id = "tpBox"; tp.hidden = true;
  tp.innerHTML = "<label>Type</label><div class=\"tp-row\" id=\"tpRow\"></div>";
  var gpField = document.getElementById("gpField");
  if (gpField) gpField.parentNode.insertBefore(tp, gpField);
  function paintTp() {
    var row = $q("#tpRow"); if (!row) return;
    row.replaceChildren();
    TYPES.forEach(function (t) {
      var b = document.createElement("button");
      b.type = "button"; b.className = "tp-opt" + (t[0] === formType ? " on" : "");
      b.textContent = t[1] + " " + t[0];
      b.onclick = function () { formType = t[0]; paintTp(); };
      row.appendChild(b);
    });
  }
  var baseSet = window.setSelectedGenres, baseGet = window.getSelectedGenres;
  if (baseSet && baseGet) {
    window.setSelectedGenres = function (value) {
      var parts = String(value || "").split(",").map(function (g) { return g.trim(); }).filter(Boolean), found = "Film", rest = [];
      parts.forEach(function (g) { if (ALIAS[g.toLowerCase()]) found = ALIAS[g.toLowerCase()]; else rest.push(g); });
      formType = found; paintTp();
      return baseSet(rest.join(", "));
    };
    window.getSelectedGenres = function () {
      var g = baseGet();
      return tp.hidden ? g : (formType + (g ? ", " + g : ""));
    };
  }
  var baseOpenM = window.openM;
  if (typeof baseOpenM === "function") {
    window.openM = function (m) {
      var r = baseOpenM.apply(this, arguments);
      try {
        tp.hidden = !((typeof modalMode !== "undefined" && modalMode === "review") || !!m);
        if (modalMode === "review" && !m) $q("#mt").textContent = "Add a review";
        paintTp();
      } catch (e) {}
      return r;
    };
  }

  /* ---------- 3. New Reviews page ---------- */
  var css = [
    "#tpBox{display:flex;flex-direction:column;gap:6px}#tpBox[hidden]{display:none}",
    ".tp-row{display:flex;flex-wrap:wrap;gap:7px}",
    ".tp-opt{padding:7px 13px;border:1px solid var(--line);border-radius:99px;background:var(--s2);font-size:13px;font-weight:600}",
    ".tp-opt.on{background:var(--a);border-color:var(--a);color:#fff}",
    ".rv-tabs{display:flex;gap:8px;overflow-x:auto;padding:2px 0 12px;scrollbar-width:none}.rv-tabs::-webkit-scrollbar{display:none}",
    ".rv-tab{flex:none;display:inline-flex;align-items:center;gap:7px;padding:9px 16px;border:1px solid var(--line);border-radius:99px;background:var(--s2);font-weight:700;font-size:14px}",
    ".rv-tab small{font:600 11px Inter,sans-serif;color:var(--m);background:var(--bg);border-radius:99px;padding:1px 7px}",
    ".rv-tab:hover{border-color:var(--a)}.rv-tab.on{background:var(--a);border-color:var(--a);color:#fff}.rv-tab.on small{background:rgba(255,255,255,.22);color:#fff}",
    ".hero{position:relative;overflow:hidden;border-radius:18px;border:1px solid var(--line);background:var(--s);margin:4px 0 14px;min-height:250px}",
    ".hero-bg{position:absolute;inset:-30px;background-size:cover;background-position:center;filter:blur(26px) brightness(.45) saturate(1.3);transform:scale(1.1)}",
    ".hero:after{content:\"\";position:absolute;inset:0;background:linear-gradient(90deg,rgba(9,12,19,.85),rgba(9,12,19,.2))}",
    ".hero-in{position:relative;z-index:2;display:flex;gap:24px;align-items:center;padding:22px 26px}",
    ".hero-poster{flex:none;width:150px;aspect-ratio:2/3;border-radius:12px;overflow:hidden;box-shadow:0 12px 34px rgba(0,0,0,.55)}",
    ".hero-poster .poster{width:100%;height:100%;aspect-ratio:auto;border-radius:0;font-size:46px}",
    ".hero-txt{min-width:0;display:flex;flex-direction:column;gap:9px;align-items:flex-start}",
    ".hero-kind{font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#ffd27a}",
    ".hero-txt h2{margin:0;font:800 clamp(24px,4vw,38px)/1.1 var(--h);overflow-wrap:anywhere}",
    ".hero-meta{display:flex;flex-wrap:wrap;gap:8px;align-items:center;color:#cfd5e2;font-size:13px}",
    ".hero-meta b{color:#f5c518;font-size:15px}",
    ".hero-nav{position:absolute;z-index:3;right:14px;top:14px;display:flex;align-items:center;gap:8px;background:rgba(9,12,19,.7);border:1px solid var(--line);border-radius:99px;padding:3px 6px;font-size:12px;font-weight:700}",
    ".hero-nav button{width:28px;height:28px;border-radius:50%;border:0;background:transparent;color:var(--t);font-size:18px}.hero-nav button:hover{background:var(--a)}",
    ".rv-genres{display:flex;gap:8px;overflow-x:auto;padding:2px 0 10px;scrollbar-width:none}.rv-genres::-webkit-scrollbar{display:none}",
    ".rv-chip{flex:none;padding:6px 14px;border:1px solid var(--line);border-radius:99px;background:var(--s2);font-size:13px;font-weight:600;color:var(--m)}",
    ".rv-chip:hover{color:var(--t);border-color:var(--a)}.rv-chip.on{background:var(--soft);border-color:var(--a);color:var(--a)}",
    ".rv-two{display:flex;flex-wrap:wrap;gap:16px;margin:8px 0 22px}.rv-two>.rv-box{flex:1 1 320px;min-width:0}",
    "body.in-rev .app{max-width:1800px}",
    ".rv-box{background:var(--s);border:1px solid var(--line);border-radius:16px;padding:14px}",
    ".rv-box h3{margin:0 0 10px;font:700 17px var(--h)}",
    ".rv-row{display:flex;align-items:center;gap:12px;width:100%;text-align:left;padding:7px;border-radius:10px;background:transparent;border:0;color:var(--t)}",
    ".rv-row:hover{background:var(--s2)}",
    ".rv-row .poster{width:44px;height:64px;aspect-ratio:auto;border-radius:7px;font-size:18px}",
    ".rv-row-t{min-width:0;flex:1}.rv-row-t b{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ".rv-row-t span{font-size:12px;color:var(--m)}.rv-row-s{font-weight:700;color:#f5c518;white-space:nowrap}",
    ".rv-sec{display:flex;align-items:center;gap:8px;margin:6px 2px 12px;font:700 20px var(--h)}",
    ".rv-sec .count{font:600 12px Inter,sans-serif;color:var(--m);background:var(--s);border:1px solid var(--line);border-radius:99px;padding:1px 9px}",
    ".rv-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:18px 14px}",
    ".rv-grid .rcard{width:auto}",
    "body:not(.in-rev) #revBtn{background:linear-gradient(135deg,#f5c518,#ff8a3c);border-color:transparent;color:#1a1200;font-weight:800;box-shadow:0 0 0 0 rgba(245,197,24,.55);animation:revPulse 2.6s infinite}",
    "body:not(.in-rev) #revBtn:hover{filter:brightness(1.08);background:linear-gradient(135deg,#f5c518,#ff8a3c)}",
    "@keyframes revPulse{0%{box-shadow:0 0 0 0 rgba(245,197,24,.5)}70%,100%{box-shadow:0 0 0 9px rgba(245,197,24,0)}}",
    ".rv-row-s.up{color:#ffb347;font-size:12px}",
    ".hero-txt{flex:1}.hero-desc{display:none}",
    "@media(max-width:560px){",
    ".rev-head{margin-bottom:10px;gap:10px}.rev-head h1{font-size:26px}.rev-search{width:100%}.rev-search{min-height:42px}",
    ".rv-tabs{margin:0 -4px;padding:2px 4px 10px;scroll-snap-type:x proximity}.rv-tab{scroll-snap-align:start;min-height:40px;font-size:13px}",
    ".hero{border-radius:14px;margin:2px 0 10px}.hero-in{padding:12px 12px 44px;gap:12px}.hero-poster{width:84px;border-radius:9px}",
    ".hero-txt{gap:6px}.hero-txt h2{font-size:21px}.hero-meta{font-size:12px;gap:6px}.hero-txt .btn{padding:8px 14px;font-size:13px}",
    ".hero-nav{right:10px;bottom:8px;top:auto}.hero-nav button{width:32px;height:32px}",
    ".rv-chip{padding:7px 13px;min-height:34px}",
    ".rv-two{gap:12px;margin:4px 0 16px}.rv-box{padding:10px;border-radius:14px}.rv-box h3{font-size:16px}.rv-row{padding:6px 4px}.rv-row .poster{width:40px;height:58px}",
    ".rv-sec{font-size:18px}.rv-grid .rcard-title{font-size:12px;margin-top:6px}.rv-grid .meta{font-size:11px}.rv-grid .rchip{left:4px;bottom:4px;font-size:11px;padding:1px 6px}.rv-grid .rmine{right:4px;top:4px;font-size:10px;padding:0 6px}",
    ".score{padding:12px 0}.rv-poster{width:110px}",
    "}",
    ".rv-layout{display:grid;grid-template-columns:minmax(0,1fr) 285px;gap:22px;align-items:start}",
    "#rvMain{min-width:0}#rvSide{display:flex;flex-direction:column;gap:14px;position:sticky;top:14px}",
    ".rv-box.side{padding:11px;border-radius:14px}.rv-box.side h3{font-size:15px;margin-bottom:6px}",
    ".rv-box.side .rv-row{padding:5px 4px;gap:10px}.rv-box.side .rv-row .poster{width:36px;height:52px;border-radius:6px;font-size:15px}",
    ".rv-row.rec{align-items:flex-start}.rv-snip{font-size:12px;color:var(--t);opacity:.8;margin-top:2px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}",
    "@media(max-width:900px){.rv-layout{display:flex;flex-direction:column;gap:0}#rvSide{display:contents}#rvRecent{order:1}#rvMain{order:2}#rvUpc{order:3;margin-top:8px}#rvRecent .rv-box{margin-bottom:12px}#rvRecent .rv-row:nth-child(n+5){display:none}}",
    "@media(max-width:700px){.rv-two>.rv-box{flex-basis:100%}.hero-in{gap:14px;align-items:flex-start}.hero{min-height:0}}",
    "@media(max-width:560px){.rv-grid{grid-template-columns:repeat(3,1fr);gap:14px 9px}.rv-tab{padding:8px 13px}.hero-nav{top:auto;bottom:10px}}"
  ].join("\n");
  var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

  var rv = $q("#revView");
  if (!rv) return;
  rv.innerHTML =
    '<div class="rev-head"><div><h1>Reviews</h1></div>' +
    '<input class="rev-search" id="revSearch" type="text" placeholder="Search titles or genres\u2026" autocomplete="off"></div>' +
    '<div class="rv-tabs" id="rvTabs"></div><div class="rv-layout"><div id="rvMain"><div id="rvHero"></div><div class="rv-genres" id="rvGenres"></div><div id="rvBody"></div></div><aside id="rvSide"><div id="rvRecent"></div><div id="rvUpc"></div></aside></div>';

  var tab = "All", gen = "", hi = 0, timer = null;
  var avg = function (m) { return m.votes > 0 ? Number(m.avg).toFixed(1) : "\u2013"; };
  var byNew = function (a, b) { return b.date.localeCompare(a.date) || a.title.localeCompare(b.title); };
  var byTop = function (a, b) { return b.avg - a.avg || b.votes - a.votes; };

  function row(m, upc) {
    var b = el("button", "rv-row"), t = el("div", "rv-row-t");
    b.type = "button";
    t.append(el("b", null, m.title), el("span", null, upc ? fmt(m.date) : icon(typeOf(m)) + " " + typeOf(m) + (genresOf(m)[0] ? " \u00b7 " + genresOf(m).slice(0, 2).join(", ") : "")));
    if (upc) {
      b.append(pe(m), t);
      b.onclick = function () { var d = parse(m.date); setView("calendar"); view = new Date(d.getFullYear(), d.getMonth(), 1); render(); if (typeof openDateDetails === "function") openDateDetails(m.date); };
      return b;
    }
    b.append(pe(m), t, el("div", "rv-row-s", "\u2605 " + avg(m)));
    b.onclick = function () { openReview(m.id); };
    return b;
  }
  function box(title, list, upc) {
    var d = el("div", "rv-box"); d.append(el("h3", null, title));
    list.forEach(function (m) { d.append(row(m, upc)); });
    return d;
  }
  function paintHero(pool) {
    var h = $q("#rvHero"); h.replaceChildren(); clearInterval(timer);
    if (!pool.length) return;
    hi = ((hi % pool.length) + pool.length) % pool.length;
    var m = pool[hi], s = el("div", "hero"), bg = el("div", "hero-bg"), inn = el("div", "hero-in"), pw = el("div", "hero-poster"), tx = el("div", "hero-txt");
    if (m.poster) bg.style.backgroundImage = "url(/poster/" + encodeURIComponent(m.poster) + ")";
    pw.append(pe(m));
    var meta = el("div", "hero-meta"); meta.append(el("b", null, "\u2605 " + avg(m)), el("span", null, m.votes > 0 ? m.votes + (m.votes === 1 ? " rating" : " ratings") : "Be the first to rate"));
    if (m.date > "1900-01-01") meta.append(el("span", null, "\u00b7 " + m.date.slice(0, 4)));
    var go = el("button", "btn p", "\u2605 Rate & review"); go.type = "button"; go.onclick = function () { openReview(m.id); };
    tx.append(el("div", "hero-kind", icon(typeOf(m)) + " " + typeOf(m) + (m.votes > 0 ? " \u00b7 Top pick" : " \u00b7 New")), el("h2", null, m.title), meta);
    if (genresOf(m).length) tx.append(el("div", "hero-meta", genresOf(m).join(" \u00b7 ")));
    tx.append(go); inn.append(pw, tx); s.append(bg, inn);
    if (pool.length > 1) {
      var nav = el("div", "hero-nav"), p = el("button", null, "\u2039"), n = el("button", null, "\u203a");
      p.type = n.type = "button"; p.setAttribute("aria-label", "Previous"); n.setAttribute("aria-label", "Next");
      p.onclick = function () { hi--; paintHero(pool); }; n.onclick = function () { hi++; paintHero(pool); };
      nav.append(p, el("span", null, (hi + 1) + " / " + pool.length), n); s.append(nav);
      timer = setInterval(function () { if (curView !== "reviews") return clearInterval(timer); hi++; paintHero(pool); }, 7000);
    }
    h.append(s);
  }

  var recent = [];
  function renderSide() {
    var r = $q("#rvRecent"), u = $q("#rvUpc"), today = iso(new Date());
    if (!r || !u) return;
    r.replaceChildren(); u.replaceChildren();
    var items = [];
    recent.forEach(function (x) {
      var m = movies.find(function (v) { return v.id === x.movie_id; });
      if (m && (tab === "All" || typeOf(m) === tab)) items.push({ x: x, m: m });
    });
    items = items.slice(0, 6);
    if (items.length) {
      var d = el("div", "rv-box side"); d.append(el("h3", null, "\uD83D\uDD25 Recent reviews"));
      items.forEach(function (it) {
        var b = el("button", "rv-row rec"), t = el("div", "rv-row-t");
        b.type = "button";
        t.append(el("b", null, it.m.title), el("span", null, "\u2605 " + it.x.score + " \u00b7 " + (it.x.name || "Movie fan") + " \u00b7 " + ago(it.x.created)));
        if (it.x.comment) t.append(el("div", "rv-snip", it.x.comment));
        b.append(pe(it.m), t);
        b.onclick = function () { openReview(it.m.id); };
        d.append(b);
      });
      r.append(d);
    }
    var up = movies.filter(function (m) { return m.date > today && (tab === "All" || typeOf(m) === tab); })
      .sort(function (a, b) { return a.date.localeCompare(b.date) || a.title.localeCompare(b.title); }).slice(0, 5);
    if (up.length) { var ub = box("\uD83D\uDCC5 Upcoming", up, true); ub.classList.add("side"); u.append(ub); }
  }
  function loadRecent() {
    fetch("/api/recent").then(function (r) { return r.json(); })
      .then(function (j) { recent = (j && j.data) || []; if (curView === "reviews") renderSide(); })
      .catch(function () {});
  }

  window.renderReviews = function () {
    if (curView !== "reviews") return;
    var today = iso(new Date()), q = revQuery.trim().toLowerCase();
    var rel = movies.filter(function (m) { return m.date <= today; });

    var tabs = $q("#rvTabs"); tabs.replaceChildren();
    [["All", "\u2728"]].concat(TYPES).forEach(function (t) {
      var n = t[0] === "All" ? rel.length : rel.filter(function (m) { return typeOf(m) === t[0]; }).length;
      var b = el("button", "rv-tab" + (tab === t[0] ? " on" : ""), t[1] + " " + t[0]);
      b.type = "button"; b.append(el("small", null, String(n)));
      b.onclick = function () { tab = t[0]; gen = ""; hi = 0; renderReviews(); };
      tabs.append(b);
    });

    var inTab = rel.filter(function (m) { return tab === "All" || typeOf(m) === tab; });
    renderSide();
    var gc = {};
    inTab.forEach(function (m) { genresOf(m).forEach(function (g) { gc[g] = (gc[g] || 0) + 1; }); });
    var gl = Object.keys(gc).sort(function (a, b) { return gc[b] - gc[a] || a.localeCompare(b); });
    if (gen && !gc[gen]) gen = "";
    var gbox = $q("#rvGenres"); gbox.replaceChildren();
    if (gl.length) {
      ["All genres"].concat(gl).forEach(function (g, i) {
        var on = i === 0 ? !gen : gen === g, b = el("button", "rv-chip" + (on ? " on" : ""), g);
        b.type = "button"; b.onclick = function () { gen = i === 0 ? "" : g; renderReviews(); };
        gbox.append(b);
      });
    }

    var list = inTab.filter(function (m) {
      return (!gen || genresOf(m).indexOf(gen) !== -1) &&
        (!q || m.title.toLowerCase().indexOf(q) !== -1 || (m.genre || "").toLowerCase().indexOf(q) !== -1);
    });
    var body = $q("#rvBody"); body.replaceChildren();
    if (!list.length) {
      paintHero([]);
      var e = el("div", "empty");
      e.append(el("strong", null, rel.length ? (q || gen ? "Nothing matches" : "No " + (tab === "All" ? "" : tab + " ") + "reviews yet") : "Nothing released yet"),
        document.createTextNode(q || gen ? "Try a different title or genre." : "Tap + Add review to be the first."));
      body.append(e); return;
    }
    var plain = !q && !gen;
    var rated = list.filter(function (m) { return m.votes > 0; }).sort(byTop);
    var fresh = list.filter(function (m) { return m.date > "1900-01-01"; }).sort(byNew);
    paintHero(plain ? (rated.length ? rated.slice(0, 6) : fresh.slice(0, 6)) : []);
    var boxes = [];
    if (plain && list.length > 3) {
      boxes.push(box("\uD83C\uDD95 Just released", fresh.slice(0, 5)));
      if (rated.length) boxes.push(box("\uD83C\uDFC6 Top rated", rated.slice(0, 5)));
      var talked = list.filter(function (m) { return m.votes > 1; }).sort(function (a, b) { return b.votes - a.votes || b.avg - a.avg; });
      if (talked.length > 2) boxes.push(box("\uD83D\uDCAC Most rated", talked.slice(0, 5)));
    }
    if (boxes.length) { var two = el("div", "rv-two"); boxes.forEach(function (b) { two.append(b); }); body.append(two); }
    var sec = el("h2", "rv-sec", tab === "All" ? "Everything" : icon(tab) + " " + tab);
    sec.append(el("span", "count", String(list.length)));
    var grid = el("div", "rv-grid");
    list.slice().sort(function (a, b) { return a.title.localeCompare(b.title); }).forEach(function (m) { grid.append(revCard(m)); });
    body.append(sec, grid);
  };
  $q("#revSearch").oninput = function (ev) { revQuery = ev.target.value; renderReviews(); };
  if (curView === "reviews") renderReviews();
  var baseView = window.setView;
  if (typeof baseView === "function") {
    window.setView = function () {
      var r = baseView.apply(this, arguments);
      document.body.classList.toggle("in-rev", curView === "reviews");
      if (curView === "reviews") loadRecent();
      return r;
    };
  }
  document.body.classList.toggle("in-rev", curView === "reviews");
  var baseApply = window.applyData;
  if (typeof baseApply === "function") {
    window.applyData = function () { var r = baseApply.apply(this, arguments); loadRecent(); return r; };
  }
  if (curView === "reviews") loadRecent();
})();

