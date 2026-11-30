// Shell of the app (the regen-image pattern): mobile drawer, collapsible sidebar, theme, sign out, breadcrumb, and the
// Settings cards for network access and the password. The tabs and every page of the app stay in the script of index.html.
(function () {
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  var token = function () { return (document.querySelector('meta[name="sa-token"]') || {}).content || ""; };
  // Where to come back to after the login: this page's own path (the login page accepts only a path of this site).
  var nextQuery = function () { var p = location.pathname + location.search + location.hash; return p === "/" ? "" : "?next=" + encodeURIComponent(p); };
  var call = function (url, data) {
    var opt = data === undefined ? { cache: "no-store" } : { method: "POST", headers: { "content-type": "application/json", "x-sa-token": token() }, body: JSON.stringify(data) };
    return fetch(url, opt).then(function (r) {
      if (r.status === 401 && url !== "/api/password") { location.href = "/login" + nextQuery(); throw new Error("Login required"); }
      return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || r.statusText); return j; });
    });
  };
  var SUN = '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M22 12h-2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>';
  var MONITOR = '<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>';
  var MOON = '<path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"/>';
  var svg = function (p) { return '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + "</svg>"; };
  var ALERT = '<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>';

  // theme: light | dark | system (cookie hp-theme, read by boot.js before first paint)
  var THEMES = ["light", "dark", "system"];
  var themeNow = function () { var m = document.cookie.match(/(?:^|; )hp-theme=([^;]*)/); return THEMES.indexOf(m && m[1]) >= 0 ? m[1] : "system"; };
  var applyTheme = function (v) { document.cookie = "hp-theme=" + v + "; Path=/; Max-Age=31536000; SameSite=Lax"; document.documentElement.classList.toggle("dark", v === "dark" || (v === "system" && matchMedia("(prefers-color-scheme: dark)").matches)); };
  // the button shows the CHOSEN mode (sun / moon / monitor = follow the system), not the resolved light or dark
  var themeIcon = function () { var v = themeNow(); $("#theme").innerHTML = svg({ light: SUN, dark: MOON, system: MONITOR }[v]); $("#theme").title = "Theme: " + v; };
  themeIcon();
  $("#theme").onclick = function () { applyTheme(THEMES[(THEMES.indexOf(themeNow()) + 1) % 3]); themeIcon(); };

  // sidebar: drawer on phones, collapse on desktop
  var closeDrawer = function () { document.documentElement.dataset.drawer = ""; $("#scrim").hidden = true; };
  $("#menu").onclick = function () { var o = document.documentElement.dataset.drawer === "open"; document.documentElement.dataset.drawer = o ? "" : "open"; $("#scrim").hidden = o; };
  $("#scrim").onclick = closeDrawer;
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && document.documentElement.dataset.drawer === "open") { closeDrawer(); $("#menu").focus(); } });
  // widening to the desktop layout ends the drawer (the sidebar is always shown there)
  var wide = matchMedia("(min-width: 64rem)"), onWide = function (e) { if (e.matches) closeDrawer(); };
  if (wide.addEventListener) wide.addEventListener("change", onWide); else if (wide.addListener) wide.addListener(onWide);
  $("#collapse").onclick = function () { var c = document.documentElement.dataset.nav === "collapsed"; document.documentElement.dataset.nav = c ? "" : "collapsed"; try { localStorage.setItem(window.__navKey || "sa.nav", c ? "" : "collapsed"); } catch (e) { /* private mode */ } };
  $("#logout").onclick = function () { call("/api/logout", {}).then(function () { location.href = "/login"; }); };

  // breadcrumb follows the pressed tab (the app script sets aria-pressed on the sidebar buttons)
  var NAMES = { overview: "Overview", store: "Library", posts: "Posts", prompt: "Run", log: "Log", settings: "Settings" };
  var crumbs = function () {
    var on = $('#tabs [aria-pressed="true"]'), key = on && on.dataset.page, name = document.body.dataset.crumb || NAMES[key] || "Overview";
    var chev = '<li class="sep" aria-hidden="true">/</li>';
    $("#crumbs").innerHTML = '<ol><li class="root"><a href="#" id="crumbHome">Social Autopilot</a></li>' + chev + '<li><span aria-current="page">' + esc(name) + "</span></li></ol>";
    $("#crumbHome").onclick = function (e) { e.preventDefault(); var b = $('#tabs [data-page="overview"]'); if (b) b.click(); else location.href = "/"; };
    closeDrawer();
  };
  new MutationObserver(crumbs).observe($("#tabs"), { attributes: true, attributeFilter: ["aria-pressed"], subtree: true });
  crumbs();

  // Settings: network access (GET /api/network) and the password (POST /api/password)
  var row = function (label, hint, ctl) { return '<div class="srow"><div class="lab"><b>' + esc(label) + "</b>" + (hint ? "<small>" + esc(hint) + "</small>" : "") + '</div><div class="ctl">' + ctl + "</div></div>"; };
  var notice = function (text) { return '<div class="notice-wrap"><div class="notice">' + svg(ALERT) + "<span>" + esc(text) + "</span></div></div>"; };
  function network() {
    return call("/api/network").then(function (n) {
      var urls = n.urls && n.urls.length ? n.urls.map(function (u) { return '<a class="mono" href="' + esc(u) + '">' + esc(u) + "</a>"; }).join("") : '<span class="muted">—</span>';
      $("#saNetworkBody").innerHTML =
        row("Mode", "", '<span class="status-text" data-state="' + (n.lan ? "waiting" : "ok") + '">' + (n.lan ? "Internal network (LAN)" : "This computer only (127.0.0.1)") + "</span>") +
        row("This computer", "", '<div class="url-list"><a class="mono" href="' + esc(n.local) + '">' + esc(n.local) + "</a></div>") +
        (n.lan ? row("LAN addresses", "Open one of these on another computer in the same network. The login is required there too.", '<div class="url-list">' + urls + "</div>") : "") +
        row("Switch mode", "Start with start-app.cmd --lan (Windows) or ./start-app.command --lan (macOS) to open the app to the network; start-app.cmd alone keeps it on this computer. Change the default password first.", "") +
        row("Port", "Fixed.", '<span class="mono">' + esc(n.port) + "</span>");
    }).catch(function (e) { $("#saNetworkBody").innerHTML = notice(e.message); });
  }
  function password() {
    return call("/api/session").then(function (s) {
      $("#saPasswordBody").innerHTML = (s.defaultPassword ? notice("You are still using the first-run password (admin123). Change it, above all before using --lan.") : "") +
        '<form id="saPwForm" autocomplete="off">' +
        row("Current password", "The first-run password is in the README.", '<input class="input" id="saPw0" type="password" autocomplete="current-password" aria-label="Current password">') +
        row("New password", "At least 8 characters.", '<input class="input" id="saPw1" type="password" autocomplete="new-password" aria-label="New password">') +
        row("Repeat new password", "", '<input class="input" id="saPw2" type="password" autocomplete="new-password" aria-label="Repeat new password"><button class="btn primary" type="submit">Change password</button>') +
        "</form>";
      $("#saPwForm").onsubmit = function (e) {
        e.preventDefault();
        var a = $("#saPw0").value, b = $("#saPw1").value, c = $("#saPw2").value;
        if (b !== c) return toast("The two new passwords differ.", true);
        call("/api/password", { current: a, next: b }).then(function () { toast("Password changed."); password(); }).catch(function (x) { toast(x.message, true); });
      };
    }).catch(function () { /* the login redirect handles a lost session */ });
  }
  function toast(msg, bad) {
    var box = $("#toasts"); if (!box) { box = document.createElement("div"); box.id = "toasts"; document.body.append(box); }
    var d = document.createElement("div"); d.className = "toast" + (bad ? "" : " ok"); d.textContent = msg; d.onclick = function () { d.remove(); }; box.append(d); setTimeout(function () { d.remove(); }, 4000);
  }
  if ($("#saNetworkBody")) network();
  if ($("#saPasswordBody")) password();
})();
