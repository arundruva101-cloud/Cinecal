/* CineCal reviews v2: category playlists (Film / Series / Anime / Gaming), hero banner,
   genre chips, ranked lists, poster grid with pagination, instant poster preloading,
   fixed-size calendar, and right column (Excited / Recent / Most rated). Loaded after genre-fix.js. */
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

  /* ---------- Calendar: every month gets the same total height (as December) ---------- */
  function fixCal() {
    var g = $q("#grid"); if (!g) return;
    var weeks = Math.max(4, Math.round(g.querySelectorAll(".day").length / 7));
    g.style.setProperty("--weeks", weeks);
  }

  var baseRender = window.render;
  if (typeof baseRender === "function") {
    window.render = function () {
      var r = baseRender.apply(this, arguments);
      try { fixCal(); } catch (e) {}
      try { warm(); } catch (e) {}
      try { paintSides(); } catch (e) {}
      return r;
    };
  }
  try { warm(); } catch (e) {}
  try { fixCal(); } catch (e) {}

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

  /* ---------- 3. Styles ---------- */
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
    "body.in-rev .app{max-width:1920px}",
    ".rv-box{background:var(--s);border:1px solid var(--line);border-radius:16px;padding:14px}",
    ".rv-box h3{margin:0 0 10px;font:700 17px var(--h)}",
    ".rv-row{display:flex;align-items:center;gap:12px;width:100%;text-align:left;padding:7px;border-radius:10px;background:transparent;border:0;color:var(--t)}",
    ".rv-row:hover{background:var(--s2)}",
    ".rv-row .poster{width:44px;height:64px;aspect-ratio:auto;border-radius:7px;font-size:18px}",
    ".rv-row-t{min-width:0;flex:1}.rv-row-t b{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ".rv-row-t span{font-size:12px;color:var(--m)}.rv-row-s{font-weight:700;color:#f5c518;white-space:nowrap}",
    ".rv-sec{display:flex;align-items:center;gap:8px;margin:6px 2px 12px;font:700 20px var(--h)}",
    ".rv-sec .count{font:600 12px Inter,sans-serif;color:var(--m);background:var(--s);border:1px solid var(--line);border-radius:99px;padding:1px 9px}",
    ".rv-grid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:22px 16px}",
    "@media(max-width:1499px){.rv-grid{grid-template-columns:repeat(6,minmax(0,1fr))}}",
    "@media(max-width:1279px){.rv-grid{grid-template-columns:repeat(5,minmax(0,1fr))}}",
    "@media(max-width:999px){.rv-grid{grid-template-columns:repeat(4,minmax(0,1fr))}}",
    ".rv-grid .rcard-title{font-size:15px}",
    ".rv-grid+.rv-two,.rv-pager+.rv-two{margin-top:30px}",
    ".rv-none{color:var(--m);font-size:13px;padding:8px 4px}",
    ".rv-list{display:flex;flex-direction:column}",
    ".rv-row.rec2{align-items:center}.rv-row.rec2 .rv-row-t b{white-space:normal;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}",
    ".rv-new{animation:recIn .55s cubic-bezier(.22,.8,.25,1) both;overflow:hidden}",
    "@keyframes recIn{from{opacity:0;transform:translateY(-16px);max-height:0}to{opacity:1;transform:none;max-height:90px}}",
    "@media(prefers-reduced-motion:reduce){.rv-new{animation:none}}",
    ".rv-grid .rcard{width:auto}",
    /* Equal-height calendar columns: Coming Up, Calendar+Top Picks and the right-side boxes share one bottom edge. */
    "@media(min-width:1200px){#calView{align-items:stretch}#calView>.side{align-self:stretch;height:100%;min-height:0;max-height:none;display:flex;flex-direction:column;overflow:hidden}#calView>.side>#list{flex:1 1 auto;min-height:0;height:0;max-height:none;overflow-y:scroll;overscroll-behavior:contain;scrollbar-gutter:stable;padding:0 8px 0 0}#calView>.side-r{position:static;align-self:stretch;height:100%;min-height:0;display:flex;flex-direction:column;gap:12px;overflow:hidden}#calRight .rv-box.side{flex:1 1 0;min-height:0;max-height:none;display:flex;flex-direction:column}#calRight .rv-box.side .rv-list{flex:1 1 auto;min-height:0;overflow-y:auto}}",
    "#calView>.side>#list{scrollbar-width:auto;scrollbar-color:#71809a #171e2d}#calView>.side>#list::-webkit-scrollbar{width:11px}#calView>.side>#list::-webkit-scrollbar-track{background:#171e2d;border-radius:99px}#calView>.side>#list::-webkit-scrollbar-thumb{background:#71809a;border:2px solid #171e2d;border-radius:99px}#calView>.side>#list::-webkit-scrollbar-thumb:hover{background:#aab5c8}",
    /* Coming Up poster cards: larger desktop posters and readable text; preserve the existing columns. */
    "@media(min-width:1200px){#list .card{padding:14px;gap:16px;align-items:center}#list .poster{width:132px;height:198px;aspect-ratio:2/3;border-radius:11px}#list .card b{font-size:19px;line-height:1.3}#list .meta{font-size:15px;line-height:1.45;margin-top:4px}#list .tag{font-size:14px;padding:4px 12px;margin-top:9px}#list .exc-pill{width:82px;font-size:18px;gap:4px}#list .exc-pill .fire{font-size:30px}#list .exc-pill small{font-size:12px}}",
    "@media(min-width:1400px){#list .poster{width:144px;height:216px}#list .card b{font-size:20px}}",
    /* Top Picks follows the Reviews poster-shelf pattern: large portrait posters with titles underneath. */
    ".cal-picks{margin:18px 0 0;padding:14px;background:var(--s);border:1px solid var(--line);border-radius:16px;overflow:hidden;min-width:0}",
    ".cal-picks-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}",
    ".cal-picks-head h2{margin:0;font:700 19px var(--h)}.cal-picks-head p{margin:2px 0 0;color:var(--m);font-size:12px}",
    ".cal-picks-viewport{width:100%;overflow-x:auto;overscroll-behavior-x:contain;scrollbar-width:thin;scrollbar-color:#64718a #171e2d;padding:2px 2px 10px}",
    ".cal-picks-track{display:flex;flex-direction:row;gap:14px;width:max-content;min-width:100%}",
    ".cal-pick{width:140px;flex:0 0 140px;display:flex;flex-direction:column;align-items:stretch;gap:0;text-align:left;padding:0;border:0;border-radius:12px;background:transparent;color:var(--t);cursor:pointer;overflow:hidden}",
    ".cal-pick:hover{background:var(--s2)}.cal-pick .poster{display:block;width:100%;height:auto;aspect-ratio:2/3;object-fit:cover;border-radius:11px;border:1px solid var(--line);overflow:hidden;font-size:36px}",
    ".cal-pick b{display:-webkit-box;min-height:36px;margin-top:7px;padding:0 2px;font-size:13px;line-height:1.3;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}",
    ".cal-pick span{display:block;padding:0 2px 5px;font-size:12px;color:#f5c518;white-space:nowrap}",
    "@media(min-width:961px) and (max-width:1199px){#calView>.side{align-self:stretch;height:100%;display:flex;flex-direction:column;min-height:0;max-height:none;overflow:hidden}#calView>.side>#list{flex:1;min-height:0;height:0;overflow-y:scroll;overscroll-behavior:contain;scrollbar-gutter:stable;padding-right:8px}#list .card{padding:14px;gap:16px;align-items:center}#list .poster{width:120px;height:180px;aspect-ratio:2/3}#list .card b{font-size:18px}#list .meta{font-size:15px}#list .tag{font-size:14px}}",
    "@media(min-width:561px) and (max-width:960px){#calView>.side{align-self:stretch;height:100%;display:flex;flex-direction:column;min-height:0;max-height:none;overflow:hidden}#calView>.side>#list{flex:1;min-height:0;height:0;overflow-y:scroll;overscroll-behavior:contain;scrollbar-gutter:stable;padding-right:8px}#list .poster{width:82px;height:123px;aspect-ratio:2/3}}",
    "@media(max-width:560px){.cal-picks{padding:11px;margin-top:12px}.cal-picks-head h2{font-size:17px}.cal-pick{width:118px;flex-basis:118px}.cal-pick b{font-size:12px}.cal-picks-track{gap:10px}#calView>.side{display:flex;flex-direction:column;max-height:none;overflow:hidden}#calView>.side>#list{max-height:1090px;overflow-y:scroll;overscroll-behavior:contain;padding-right:8px;scrollbar-width:auto}#list .poster{width:86px;height:129px;aspect-ratio:2/3}}",
    /* FIX: Coming up cards were shrinking inside the fixed-height list and clipping posters/text. Keep every card at its natural size; the list scrolls instead. Box size is unchanged. */
    "#list>.up-item{flex:none}@media(min-width:1200px){#list .poster{width:116px;height:174px}#list .exc-pill{width:72px}#list .card{gap:14px}}",
    /* PHONE: Coming up goes last; hide Top Picks, Most excited and Top rated; Recent reviews is a short scrolling box (about 5-6 rows). */
    "@media(max-width:560px){.cal-picks{display:none!important}#calRight [data-box='exc'],#calRight [data-box='most']{display:none!important}#calView>.side{order:3}#calView>.side-r{order:4}#calRight .rv-box.side{max-height:none;min-height:0}#calRight .rv-box.side .rv-list{max-height:440px;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}#rvRecent .rv-box.side .rv-list{max-height:326px;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}}",
    /* Reviews page: Recent reviews box is short, shows 4 rows, rest scrolls inside. */
    "#rvRecent .rv-box.side{display:flex;flex-direction:column;max-height:none;min-height:0}#rvRecent .rv-box.side .rv-list{max-height:324px;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;padding-right:4px;scrollbar-width:thin}",
    "body:not(.in-rev) #revBtn{background:linear-gradient(135deg,#f5c518,#ff8a3c);border-color:transparent;color:#1a1200;font-weight:800;box-shadow:0 0 0 0 rgba(245,197,24,.55);animation:revPulse 2.6s infinite}",
    "body:not(.in-rev) #revBtn:hover{filter:brightness(1.08);background:linear-gradient(135deg,#f5c518,#ff8a3c)}",
    "body.in-rev #revBtn,#revBtn.to-cal{background:linear-gradient(135deg,#38bdf8,#2563eb)!important;border-color:transparent!important;color:#fff!important;font-weight:800;box-shadow:0 0 0 0 rgba(56,189,248,.55);animation:calPulse 2.6s infinite}",
    "body.in-rev #revBtn:hover,#revBtn.to-cal:hover{filter:brightness(1.1);background:linear-gradient(135deg,#38bdf8,#2563eb)!important}",
    "@keyframes calPulse{0%{box-shadow:0 0 0 0 rgba(56,189,248,.5)}70%,100%{box-shadow:0 0 0 9px rgba(56,189,248,0)}}",
    "@keyframes revPulse{0%{box-shadow:0 0 0 0 rgba(245,197,24,.5)}70%,100%{box-shadow:0 0 0 9px rgba(245,197,24,0)}}",
    ".rv-row-s.up{color:#ffb347;font-size:13px;display:inline-flex;align-items:center;gap:4px}",
    ".rv-row-s.up .fire{font-size:15px}",
    ".hero-txt{flex:1}.hero-desc{display:none}",
    ".rv-layout{display:grid;grid-template-columns:minmax(0,1fr) 350px;gap:24px;align-items:start}",
    "#rvMain{min-width:0}#rvSide{display:flex;flex-direction:column;gap:12px;position:sticky;top:8px;margin-top:-6px}",
    ".rv-box.side{padding:14px;border-radius:14px}.rv-box.side h3{font-size:16px;margin-bottom:8px}",
    ".rv-box.side .rv-row{padding:6px 4px;gap:12px}.rv-box.side .rv-row .poster{width:46px;height:67px;border-radius:7px;font-size:16px}",
    ".rv-row.rec{align-items:flex-start}.rv-snip{font-size:12px;color:var(--t);opacity:.8;margin-top:2px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}",

    /* ---- Pagination (1 2 3 ...) ---- */
    ".rv-pager{display:flex;justify-content:center;align-items:center;gap:6px;margin:24px auto 8px;flex-wrap:wrap}",
    ".rv-pg{min-width:40px;height:40px;padding:0 12px;border:1px solid var(--line);border-radius:10px;background:var(--s2);font-weight:700;font-size:15px}",
    ".rv-pg:hover:not(:disabled){border-color:var(--a)}",
    ".rv-pg.on{background:var(--a);border-color:var(--a);color:#fff}",
    ".rv-pg:disabled{opacity:.35;cursor:default}",
    ".rv-gap{color:var(--m);padding:0 2px}",
    ".rv-sec .rv-sort{margin-left:auto;background:var(--s2);color:var(--t);border:1px solid var(--line);border-radius:10px;padding:7px 10px;font:600 13px Inter,sans-serif;max-width:55%}.rv-sec .rv-sort:focus-visible{outline:2px solid var(--a)}",

    /* ---- Calendar: same height for every month (based on a 5-week month like December) ---- */
    "#grid{--base:154px;--weeks:5}",
    "@media(max-width:960px){#grid{--base:148px}}",
    "@media(max-width:560px){#grid{--base:68px}}",
    "@media(max-width:380px){#grid{--base:62px}}",
    "#grid .day,#grid .day.multi{height:calc(var(--base) * 5 / var(--weeks));min-height:0}",

    /* ---- Right column on calendar page ---- */
    "#calRight .rv-box.side{padding:14px;max-height:min(46vh,560px);display:flex;flex-direction:column;min-height:190px}",
    "#calRight .rv-box.side .rv-list{min-height:0;overflow-y:auto;overscroll-behavior:contain;padding-right:4px;scrollbar-width:thin}",
    "#calRight .rv-box.side .rv-list::-webkit-scrollbar{width:6px}#calRight .rv-box.side .rv-list::-webkit-scrollbar-thumb{background:var(--line);border-radius:99px}",
    "#calRight .rv-box.side .rv-none{margin-top:auto}",

    /* ---- Tablet / phone layout for the Reviews page ---- */
    "#rvUpc{margin-top:14px}#rvUpc .rv-box.side{max-height:310px;display:flex;flex-direction:column;overflow:hidden}#rvUpc .rv-box.side .rv-list{min-height:0;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;padding-right:4px}#rvUpc .rv-box.side .rv-list::-webkit-scrollbar{width:6px}#rvUpc .rv-box.side .rv-list::-webkit-scrollbar-thumb{background:var(--line);border-radius:99px}",
    "@media(max-width:900px){.rv-layout{display:flex;flex-direction:column;gap:14px}#rvSide{display:contents}#rvMain{order:1;width:100%}#rvRecent{order:2;width:100%}#rvUpc{order:3;width:100%;margin-top:0}#rvRecent .rv-box{margin-bottom:12px}}",
    "@media(max-width:700px){.rv-two>.rv-box{flex-basis:100%}.hero-in{gap:14px;align-items:flex-start}.hero{min-height:0}}",
    /* DESKTOP ONLY (901px+): Recent reviews = double length, ends at the 3rd poster row; Upcoming sits beside Just released / Top rated / Most rated with the same length. Phone/tablet untouched. */
    "@media(min-width:901px){#rvSide{position:static}#rvSide #rvRecent .rv-box.side{box-sizing:border-box;display:flex;flex-direction:column;max-height:none;min-height:0;overflow:hidden}#rvSide #rvRecent .rv-box.side .rv-list{flex:1 1 auto;min-height:0;max-height:648px;overflow-y:auto}#rvSide.rv-sync #rvRecent .rv-box.side .rv-list{max-height:none}#rvSide #rvUpc .rv-box.side{box-sizing:border-box}#rvSide #rvUpc .rv-box.side .rv-list{flex:1 1 auto;min-height:0}}",
    /* DESKTOP ONLY: Recent reviews has NO inner scroll. Fixed number of rows; the wheel scrolls the whole page. */
    "@media(min-width:901px){#rvSide #rvRecent .rv-box.side .rv-list>.rv-row{flex:1 1 79px;max-height:110px}}",
    "@media(min-width:901px){#rvSide #rvRecent .rv-box.side .rv-list{overflow:hidden!important;max-height:none!important;overscroll-behavior:auto!important}}",
    "@media(max-width:560px){",
    "#calRight .rv-box.side{max-height:42vh;min-height:160px}",
    ".rev-head{flex-direction:column;align-items:stretch;margin-bottom:10px;gap:10px}.rev-head h1{font-size:26px}",
    ".rev-search{width:100%;min-height:44px;font-size:16px}",
    ".rv-tabs{margin:0 -4px;padding:2px 4px 10px;scroll-snap-type:x proximity}.rv-tab{scroll-snap-align:start;min-height:40px;font-size:13px;padding:8px 13px}",
    ".hero{border-radius:14px;margin:2px 0 10px}",
    ".hero-in{padding:14px 12px 56px;gap:12px;align-items:center}",
    ".hero-poster{width:96px;border-radius:9px}",
    ".hero-txt{gap:6px}",
    ".hero-txt h2{font-size:20px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}",
    ".hero-meta{font-size:12px;gap:6px}",
    ".hero-txt .btn{padding:8px 14px;font-size:13px}",
    ".hero-nav{left:50%;right:auto;transform:translateX(-50%);top:auto;bottom:10px}.hero-nav button{width:32px;height:32px}",
    ".rv-chip{padding:7px 13px;min-height:38px}",
    ".rv-two{display:none}",
    ".rv-box{padding:10px;border-radius:14px}.rv-box h3{font-size:16px}.rv-row{padding:6px 4px}.rv-row .poster{width:40px;height:58px}",
    ".rv-sec{font-size:18px}",
    ".rv-grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:14px 9px}",
    ".rv-grid .rcard-title{font-size:12px;margin-top:6px}.rv-grid .meta{font-size:11px}",
    ".rv-grid .rchip{left:4px;bottom:4px;font-size:11px;padding:1px 6px}.rv-grid .rmine{right:4px;top:4px;font-size:10px;padding:0 6px}",
    ".score{padding:12px 0}.rv-poster{width:110px}",
    ".rv-pg{min-width:42px;height:42px;padding:0 10px}",
    "}",
    /* v6 PHONE/TABLET: no scroll boxes inside the page. Calendar first, then Coming up as plain cards; whole page scrolls. */
    "@media(max-width:960px){#calView>.side{height:auto!important;max-height:none!important;overflow:visible!important;display:block!important;align-self:auto!important}#calView>.side>#list{height:auto!important;max-height:none!important;overflow:visible!important;flex:none!important;padding-right:0!important}#list .up-item{content-visibility:auto;contain-intrinsic-size:auto 150px}}",
    "@media(max-width:560px){#calView>.side-r{display:none!important}#calView>.cal{order:1}#calView>.side{order:2!important;background:transparent!important;border:0!important;border-radius:0!important;padding:0!important}#calView>.side>h2{margin:18px 2px 12px}}",
    /* v6 Reviews page: stacked layout (phone/tablet) shows side lists in full, no nested scrolling; capped at 6 rows. */
    "@media(max-width:900px){#rvRecent .rv-box.side .rv-list{max-height:none!important;overflow:visible!important}#rvUpc .rv-box.side{max-height:none!important;overflow:visible!important}#rvUpc .rv-box.side .rv-list{overflow:visible!important;max-height:none!important}#rvRecent .rv-list>:nth-child(n+7),#rvUpc .rv-list>:nth-child(n+7){display:none}.rv-sec{scroll-margin-top:12px}.rv-grid .rcard-poster{contain:paint}}",
    "@media(max-width:560px){.rv-tabs,.rv-genres{margin:0 -10px;padding-left:10px;padding-right:10px;-webkit-overflow-scrolling:touch}.hero-in{padding-bottom:58px}.hero-poster{width:92px}#rvSide .rv-box.side{padding:12px}#rvSide .rv-box.side h3{margin-bottom:6px}.rev-head h1{margin:0}}",
    "@media(min-width:901px){.hero-in{padding-right:150px}}",
    /* PHONE ONLY: Coming up list no longer traps the scroll - at its end/top the swipe passes on to the page. */
    "#list,#calView .side,#calView>.side>#list,#calRight .rv-box.side .rv-list,#rvRecent .rv-box.side .rv-list,#rvUpc .rv-box.side .rv-list,.side{overscroll-behavior:auto!important;overscroll-behavior-y:auto!important}"
  ].join("\n");
  var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

  var rv = $q("#revView");
  if (!rv) return;
  rv.innerHTML =
    '<div class="rev-head"><div><h1>Reviews</h1></div>' +
    '<input class="rev-search" id="revSearch" type="text" placeholder="Search titles or genres\u2026" autocomplete="off"></div>' +
    '<div class="rv-layout"><div id="rvMain"><div id="rvHero"></div><div class="rv-tabs" id="rvTabs"></div><div class="rv-genres" id="rvGenres"></div><div id="rvBody"></div></div><aside id="rvSide"><div id="rvRecent"></div><div id="rvUpc"></div></aside></div>';

  var sortBy = "new", SORTS = [["new", "Newest added"], ["az", "A \u2013 Z"], ["top", "Top rated"], ["most", "Most rated"], ["rel", "Release date"]];
  var tab = "All", gen = "", hi = 0, timer = null, lastFk = "", page = 1;
  function cols() { var w = window.innerWidth; return w <= 560 ? 3 : w <= 999 ? 4 : w <= 1279 ? 5 : w <= 1499 ? 6 : 7; }
  var avg = function (m) { return m.votes > 0 ? Number(m.avg).toFixed(1) : "\u2013"; };
  var byNew = function (a, b) { return b.date.localeCompare(a.date) || a.title.localeCompare(b.title); };
  var byTop = function (a, b) { return b.avg - a.avg || b.votes - a.votes; };

  function row(m, upc) {
    var b = el("button", "rv-row"), t = el("div", "rv-row-t");
    b.type = "button";
    t.append(el("b", null, upc ? dispTitle(m) : m.title), el("span", null, upc ? fmt(m.date) : icon(typeOf(m)) + " " + typeOf(m) + (m._eps ? " \u00b7 " + m._eps.length + " eps" : "") + (genresOf(m)[0] ? " \u00b7 " + genresOf(m).slice(0, 2).join(", ") : "")));
    if (upc) {
      b.append(pe(m), t);
      b.onclick = function () { if (typeof isSoon === "function" && isSoon(m.date)) { if (typeof toast === "function") toast("Release date is not announced yet"); return; } var d = parse(m.date); setView("calendar"); view = new Date(d.getFullYear(), d.getMonth(), 1); render(); if (typeof openDateDetails === "function") openDateDetails(m.date); };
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

  /* ---- Pagination ---- */
  function goPage(p) {
    page = p; renderReviews();
    var s = $q(".rv-sec"); if (s && s.scrollIntoView) s.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function pager(pages) {
    var nav = el("nav", "rv-pager"); nav.setAttribute("aria-label", "Pages");
    function mk(label, p, on, off) {
      var b = el("button", "rv-pg" + (on ? " on" : ""), label);
      b.type = "button"; b.disabled = !!off;
      if (!off) b.onclick = function () { goPage(p); };
      return b;
    }
    nav.append(mk("\u2039", page - 1, false, page <= 1));
    var last = 0;
    for (var i = 1; i <= pages; i++) {
      if (i === 1 || i === pages || Math.abs(i - page) <= 1) {
        if (last && i - last > 1) nav.append(el("span", "rv-gap", "\u2026"));
        nav.append(mk(String(i), i, i === page, false));
        last = i;
      }
    }
    nav.append(mk("\u203a", page + 1, false, page >= pages));
    return nav;
  }

  /* ---- Recent reviews: cached, never flashes, new items slide in on top ---- */
  /* Desktop Recent reviews: number of rows. null = auto (as many as fit the box). Set a number (e.g. 10) to force it. */
  var RECENT_DESKTOP_ROWS = null, deskN = 8;
  var RKEY = "cinecal_recent_v2", recent = [], recentReady = false, fresh = {};
  try { var rc = localStorage.getItem(RKEY); if (rc !== null) { recent = JSON.parse(rc) || []; recentReady = true; } } catch (e) {}

  function openAnywhere(id) {
    if (curView !== "reviews") setView("reviews");
    openReview(id);
  }
  function sideBox(host, key, title) {
    var b = host.querySelector('[data-box="' + key + '"]');
    if (!b) {
      b = el("div", "rv-box side"); b.dataset.box = key;
      b.append(el("h3", null, title), el("div", "rv-list"), el("div", "rv-none"));
      host.append(b);
    }
    return b;
  }
  function reconcile(box, items, noneText) {
    var listEl = box.querySelector(".rv-list"), old = {}, want = {}, prev = null;
    Array.prototype.forEach.call(listEl.children, function (c) { old[c.dataset.k] = c; });
    items.forEach(function (it) { want[it.key] = 1; });
    Object.keys(old).forEach(function (k) { if (!want[k]) old[k].remove(); });
    items.forEach(function (it) {
      var n = old[it.key];
      if (n && n.dataset.sig !== it.sig) { var r = it.build(); r.dataset.k = it.key; r.dataset.sig = it.sig; n.replaceWith(r); n = r; }
      else if (!n) { n = it.build(); n.dataset.k = it.key; n.dataset.sig = it.sig; if (fresh[it.key]) n.classList.add("rv-new"); }
      var ref = prev ? prev.nextSibling : listEl.firstChild;
      if (n !== ref) listEl.insertBefore(n, ref);
      prev = n;
    });
    var none = box.querySelector(".rv-none");
    none.textContent = items.length ? "" : noneText;
    none.hidden = !!items.length;
  }
  function recRow(m, onOpen) {
    var b = el("button", "rv-row rec2"), t = el("div", "rv-row-t");
    b.type = "button";
    t.append(el("b", null, dispTitle(m)));
    b.append(pe(m), t, el("div", "rv-row-s", "\u2605 " + m._score));
    b.onclick = onOpen;
    return b;
  }
  function paintRecent(host, filterTab, limit, fillBox) {
    if (!host || !recentReady || typeof movies === "undefined") return;
    function collect(dedupe) {
      var out = [], seenMovie = {};
      recent.forEach(function (x) {
        if (out.length >= limit) return;
        if (dedupe && seenMovie[x.movie_id]) return;   // one movie = only its latest rating
        var m = movies.find(function (v) { return v.id === x.movie_id; });
        if (!m || (filterTab && filterTab !== "All" && typeOf(m) !== filterTab)) return;
        seenMovie[x.movie_id] = 1;
        out.push({
          key: "r" + x.rid, sig: dispTitle(m) + "|" + m.poster + "|" + x.score,
          build: function () { var c = Object.assign({}, m); c._score = x.score; return recRow(c, function () { openAnywhere(m.id); }); }
        });
      });
      return out;
    }
    var items = collect(true);
    // Big desktop box: if there are not enough different movies to fill it, also list repeat reviews of the same movie.
    if (fillBox && items.length < limit) items = collect(false);
    reconcile(sideBox(host, "recent", "\uD83D\uDCDD Recent reviews"), items, "No reviews here yet");
  }
  function paintMostRated(host) {
    if (!host || typeof movies === "undefined" || !movies.length) return;
    var today = iso(new Date());
    var list = collapseSeries(movies.filter(function (m) { return m.date <= today && m.votes > 0; }))
      .sort(function (a, b) { return b.votes - a.votes || b.avg - a.avg; }).slice(0, 4);
    var items = list.map(function (m) {
      return {
        key: "m" + m.id, sig: dispTitle(m) + "|" + m.poster + "|" + m.votes + "|" + avg(m),
        build: function () {
          var b = el("button", "rv-row"), t = el("div", "rv-row-t");
          b.type = "button";
          t.append(el("b", null, m.title + (m._eps ? " \u00b7 " + m._eps.length + " eps" : "")), el("span", null, m.votes + (m.votes === 1 ? " rating" : " ratings")));
          b.append(pe(m), t, el("div", "rv-row-s", "\u2605 " + avg(m)));
          b.onclick = function () { openAnywhere(m.id); };
          return b;
        }
      };
    });
    reconcile(sideBox(host, "most", "\uD83C\uDFC6 Top rated"), items, "No ratings yet");
  }
  /* Excited count: if your movie object uses another field name, add it here. */
  function excOf(m) {
    var v = m.exc != null ? m.exc : m.excited != null ? m.excited : m.excited_count != null ? m.excited_count :
      m.excitedCount != null ? m.excitedCount : m.excitedVotes != null ? m.excitedVotes : m.excited_votes;
    return Number(v) || 0;
  }
  function paintExcited(host) {
    if (!host || typeof movies === "undefined" || !movies.length) return;
    var today = iso(new Date());
    var list = collapseDay(movies.filter(function (m) { return m.date > today; })).filter(function (m) { return excOf(m) > 0; })
      .sort(function (a, b) { return excOf(b) - excOf(a) || a.date.localeCompare(b.date); }).slice(0, 20);
    reconcile(sideBox(host, "exc", "\uD83D\uDD25 Most excited"), list.map(function (m) {
      return {
        key: "x" + m.id, sig: dispTitle(m) + "|" + m.poster + "|" + excOf(m) + "|" + m.date,
        build: function () {
          var b = row(m, true), s = el("div", "rv-row-s up");
          s.innerHTML = '<svg class="fire"><use href="#fireIcon"/></svg> ' + excOf(m);
          b.append(s); return b;
        }
      };
    }), "No excited votes yet");
  }
  var calPicksSig = "";
  function paintCalendarPicks() {
    var cal = $q("#calView .cal");
    if (!cal || typeof movies === "undefined") return;
    var host = cal.querySelector(".cal-picks");
    if (!host) {
      host = el("section", "cal-picks");
      host.setAttribute("aria-label", "Top Picks — Rate and Review");
      cal.appendChild(host);
    }
    var today = iso(new Date());
    var pool = collapseSeries(movies.filter(function (m) { return m.date <= today; })).filter(function (m) { return m.poster; })
      .sort(function (a, b) { return (b.votes || 0) - (a.votes || 0) || (b.avg || 0) - (a.avg || 0) || byDateNew(a, b); })
      .slice(0, 6);
    if (!pool.length) {
      host.innerHTML = '<div class="cal-picks-head"><div><h2>✨ Top Picks</h2><p>Rate &amp; Review your favourite movies</p></div></div><div class="rv-none">Released movie posters will appear here.</div>';
      return;
    }
    var sig = pool.map(function (m) { return m.id + ":" + m.poster + ":" + m.votes + ":" + m.avg; }).join("|");
    if (sig === calPicksSig && host.querySelector(".cal-picks-track")) return;
    calPicksSig = sig;
    host.replaceChildren();
    var head = el("div", "cal-picks-head"), label = el("div");
    label.append(el("h2", null, "✨ Top Picks"), el("p", null, "Rate & Review · Six featured movies"));
    var action = el("button", "btn p", "★ Rate & Review"); action.type = "button";
    action.onclick = function () { setView("reviews"); };
    head.append(label, action);
    var viewport = el("div", "cal-picks-viewport"), track = el("div", "cal-picks-track");
    function makePick(m) {
      var b = el("button", "cal-pick"); b.type = "button"; b.append(pe(m));
      b.append(el("b", null, m.title), el("span", null, "★ " + avg(m) + " · Rate"));
      b.onclick = function () { openAnywhere(m.id); };
      return b;
    }
    pool.forEach(function (m) { track.append(makePick(m)); });
    viewport.append(track); host.append(head, viewport);
  }
  function byDateNew(a, b) { return b.date.localeCompare(a.date) || a.title.localeCompare(b.title); }

  function paintCal() {
    paintCalendarPicks();
    var h = $q("#calRight"); if (!h) return;
    // create boxes in the wanted order: Excited, Recent, Top rated
    sideBox(h, "exc", "\uD83D\uDD25 Most excited");
    sideBox(h, "recent", "\uD83D\uDCDD Recent reviews");
    sideBox(h, "most", "\uD83C\uDFC6 Top rated");
    paintExcited(h);
    paintRecent(h, "All", 15);
    paintMostRated(h);
  }
  function renderSide() {
    var r = $q("#rvRecent"), u = $q("#rvUpc"), today = iso(new Date());
    if (!r || !u) return;
    paintRecent(r, tab, window.innerWidth > 900 ? (RECENT_DESKTOP_ROWS || deskN) : 15, window.innerWidth > 900);
    var up = collapseDay(movies.filter(function (m) { return m.date > today && (tab === "All" || typeOf(m) === tab); }))
      .sort(function (a, b) { return a.date.localeCompare(b.date) || a.title.localeCompare(b.title); }).slice(0, 10);
    reconcile(sideBox(u, "upc", "\uD83D\uDCC5 Upcoming"), up.map(function (m) {
      return { key: "u" + m.id, sig: dispTitle(m) + "|" + m.poster + "|" + m.date, build: function () { var b = row(m, true); b.classList.add("rec2"); return b; } };
    }), "Nothing upcoming here yet");
  }
  function paintSides() {
    paintCal();
    if (curView === "reviews") { renderSide(); schedSync(); }
  }
  function loadRecent() {
    fetch("/api/recent?limit=40").then(function (r) { return r.json(); })
      .then(function (j) {
        var data = (j && j.data) || [], had = {};
        recent.forEach(function (x) { had[x.rid] = 1; });
        if (recentReady) data.forEach(function (x) {
          if (!had[x.rid]) { fresh["r" + x.rid] = 1; setTimeout(function () { delete fresh["r" + x.rid]; }, 2500); }
        });
        recent = data; recentReady = true;
        try { localStorage.setItem(RKEY, JSON.stringify(data)); } catch (e) {}
        paintSides();
      })
      .catch(function () {});
  }

  /* ---- Desktop only: line up the right column with the main column ---- */
  var syncRaf = 0;
  function schedSync() { cancelAnimationFrame(syncRaf); syncRaf = requestAnimationFrame(syncRev); }
  function syncRev() {
    var side = $q("#rvSide"), rw = $q("#rvRecent"), uw = $q("#rvUpc"), main = $q("#rvMain");
    if (!side || !rw || !uw || !main) return;
    var rb = rw.querySelector(".rv-box.side"), ub = uw.querySelector(".rv-box.side");
    function reset() {
      side.classList.remove("rv-sync");
      if (rb) rb.style.height = "";
      if (ub) { ub.style.height = ""; ub.style.maxHeight = ""; }
      uw.style.marginTop = "";
    }
    if (curView !== "reviews" || window.innerWidth <= 900 || !rb || !main.offsetHeight) { reset(); return; }
    var rt = rb.getBoundingClientRect().top;
    var grid = $q("#rvBody .rv-grid"), two = $q("#rvBody .rv-two");
    var h3 = rb.querySelector("h3"), cs = getComputedStyle(rb);
    var chrome = (h3 ? h3.offsetHeight + parseFloat(getComputedStyle(h3).marginBottom || 0) : 0) + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + 2;
    var minH = Math.round(chrome + 648);                       // double the old 324px list
    var toGrid = grid ? Math.round(grid.getBoundingClientRect().bottom - rt) : 0; // bottom of the 3rd poster row
    var rh = Math.max(minH, toGrid);
    side.classList.add("rv-sync");
    rb.style.height = rh + "px";
    var rowEl = rb.querySelector(".rv-row"), rowH = rowEl ? rowEl.offsetHeight : 79;
    var fit = RECENT_DESKTOP_ROWS || Math.max(3, Math.floor((rh - chrome) / (rowH || 79)));
    if (fit !== deskN) { deskN = fit; paintRecent(rw, tab, deskN, true); }
    if (ub && two) {
      var tr = two.getBoundingClientRect();
      ub.style.maxHeight = "none";
      ub.style.height = Math.round(tr.height) + "px";          // same length as Just released / Top rated / Most rated
      uw.style.marginTop = Math.max(0, Math.round(tr.top - (rt + rh) - 12)) + "px"; // 12px = column gap
    } else if (ub) { ub.style.height = ""; ub.style.maxHeight = ""; uw.style.marginTop = ""; }
  }

  window.renderReviews = function () {
    if (curView !== "reviews") return;
    var today = iso(new Date()), q = revQuery.trim().toLowerCase();
    var rel = collapseSeries(movies.filter(function (m) { return m.date <= today; }));

    var tabs = $q("#rvTabs"); tabs.replaceChildren();
    [["All", "\u2728"]].concat(TYPES).forEach(function (t) {
      var n = t[0] === "All" ? rel.length : rel.filter(function (m) { return typeOf(m) === t[0]; }).length;
      var b = el("button", "rv-tab" + (tab === t[0] ? " on" : ""), t[1] + " " + t[0]);
      b.type = "button"; b.append(el("small", null, String(n)));
      b.onclick = function () { tab = t[0]; gen = ""; hi = 0; page = 1; renderReviews(); };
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
        b.type = "button"; b.onclick = function () { gen = i === 0 ? "" : g; page = 1; renderReviews(); };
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
      body.append(e); schedSync(); return;
    }
    var plain = !q && !gen;
    var rated = list.filter(function (m) { return m.votes > 0; }).sort(byTop);
    var newest = list.filter(function (m) { return m.date > "1900-01-01"; }).sort(byNew);
    paintHero(plain ? (rated.length ? rated.slice(0, 6) : newest.slice(0, 6)) : []);
    var fk = tab + "|" + gen + "|" + q + "|" + sortBy;
    if (fk !== lastFk) { lastFk = fk; page = 1; }

    var byAZ = function (a, b) { return a.title.localeCompare(b.title); };
    var sorters = {
      az: byAZ,
      new: function (a, b) { return String(b.added || "").localeCompare(String(a.added || "")) || byAZ(a, b); },
      top: function (a, b) { return (b.votes > 0) - (a.votes > 0) || (b.avg || 0) - (a.avg || 0) || b.votes - a.votes || byAZ(a, b); },
      most: function (a, b) { return (b.votes || 0) - (a.votes || 0) || (b.avg || 0) - (a.avg || 0) || byAZ(a, b); },
      rel: function (a, b) { return b.date.localeCompare(a.date) || byAZ(a, b); }
    };
    var sorted = list.slice().sort(sorters[sortBy] || sorters.new);
    var per = cols() * (window.innerWidth <= 560 ? 4 : 3);
    var pages = Math.max(1, Math.ceil(sorted.length / per));
    if (page > pages) page = pages;
    if (page < 1) page = 1;

    var sec = el("h2", "rv-sec", tab === "All" ? "Everything" : icon(tab) + " " + tab);
    sec.append(el("span", "count", String(list.length)));
    var sel = el("select", "rv-sort"); sel.setAttribute("aria-label", "Sort by");
    SORTS.forEach(function (o) { var op = el("option", null, o[1]); op.value = o[0]; if (o[0] === sortBy) op.selected = true; sel.append(op); });
    sel.onchange = function () { sortBy = sel.value; page = 1; renderReviews(); };
    sec.append(sel);
    var grid = el("div", "rv-grid");
    sorted.slice((page - 1) * per, page * per).forEach(function (m) { grid.append(revCard(m)); });
    body.append(sec, grid);
    if (pages > 1) body.append(pager(pages));

    var boxes = [];
    if (plain && list.length > 3) {
      boxes.push(box("\uD83C\uDD95 Just released", newest.slice(0, 5)));
      if (rated.length) boxes.push(box("\uD83C\uDFC6 Top rated", rated.slice(0, 5)));
      var talked = list.filter(function (m) { return m.votes > 1; }).sort(function (a, b) { return b.votes - a.votes || b.avg - a.avg; });
      if (talked.length > 2) boxes.push(box("\uD83D\uDCAC Most rated", talked.slice(0, 5)));
    }
    if (boxes.length) { var two = el("div", "rv-two"); boxes.forEach(function (b) { two.append(b); }); body.append(two); }
    schedSync();
  };
  $q("#revSearch").oninput = function (ev) { revQuery = ev.target.value; renderReviews(); };
  if (curView === "reviews") renderReviews();
  var baseView = window.setView;
  if (typeof baseView === "function") {
    window.setView = function () {
      var r = baseView.apply(this, arguments);
      document.body.classList.toggle("in-rev", curView === "reviews"); var rb_ = $q("#revBtn"); if (rb_) rb_.classList.toggle("to-cal", curView === "reviews");
      loadRecent(); paintSides();
      return r;
    };
  }
  document.body.classList.toggle("in-rev", curView === "reviews"); (function(){ var b = $q("#revBtn"); if (b) b.classList.toggle("to-cal", curView === "reviews"); })();
  var baseApply = window.applyData;
  if (typeof baseApply === "function") {
    window.applyData = function () { var r = baseApply.apply(this, arguments); loadRecent(); return r; };
  }
  loadRecent();
  if (window.ResizeObserver) new ResizeObserver(schedSync).observe($q("#rvMain"));
  window.addEventListener("load", schedSync);
  schedSync();
  setInterval(function () { if (!document.hidden) loadRecent(); }, 60000);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) loadRecent(); });
  var rz = null, lastCols = cols();
  window.addEventListener("resize", function () {
    schedSync();
    clearTimeout(rz);
    rz = setTimeout(function () { if (cols() !== lastCols) { lastCols = cols(); if (curView === "reviews") renderReviews(); } }, 200);
  });
  /* ---- ALL SCROLL BOXES: when a box hits its top/end, the wheel/swipe continues scrolling the whole page ---- */
  (function () {
    var LOCKED = ".modal,.date-modal,.srch-box,.srch-ov,[role='dialog']";
    function canY(el) {
      var o = getComputedStyle(el).overflowY;
      return (o === "auto" || o === "scroll") && el.scrollHeight > el.clientHeight + 1;
    }
    function room(el, dir) { // can this element still scroll in direction dir (+1 down, -1 up)?
      return dir > 0 ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop > 0;
    }
    // true if some scrollable ancestor (below the page) can still move in this direction
    function innerCanScroll(t, dir) {
      for (var el = t; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
        if (canY(el) && room(el, dir)) return true;
      }
      return false;
    }
    function hasScrollBox(t) {
      for (var el = t; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
        if (canY(el)) return true;
      }
      return false;
    }
    function locked(t) { return t && t.closest && t.closest(LOCKED); }

    // Mouse wheel / trackpad
    window.addEventListener("wheel", function (e) {
      if (e.ctrlKey || e.defaultPrevented || !e.deltaY || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      var t = e.target;
      if (!t || !t.closest || locked(t) || !hasScrollBox(t)) return;
      var dir = e.deltaY > 0 ? 1 : -1;
      if (innerCanScroll(t, dir)) return;            // box still has room: let it scroll
      var k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? window.innerHeight : 1;
      e.preventDefault();                            // box is at its end: scroll the page directly
      window.scrollBy(0, e.deltaY * k);
    }, { passive: false });

    // Touch swipe
    var tgt = null, lastY = 0;
    document.addEventListener("touchstart", function (e) {
      tgt = (e.touches.length === 1 && !locked(e.target) && hasScrollBox(e.target)) ? e.target : null;
      if (tgt) lastY = e.touches[0].clientY;
    }, { passive: true });
    document.addEventListener("touchmove", function (e) {
      if (!tgt || !e.touches.length) return;
      var y = e.touches[0].clientY, dy = y - lastY; lastY = y;
      if (!dy) return;
      var dir = dy < 0 ? 1 : -1;                     // finger up = scroll down
      if (!innerCanScroll(tgt, dir)) window.scrollBy(0, -dy);
    }, { passive: true });
    document.addEventListener("touchend", function () { tgt = null; }, { passive: true });
    document.addEventListener("touchcancel", function () { tgt = null; }, { passive: true });
  })();
})();
