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
  // theme: boot.js owns it (window.applyTheme / themeMode: cookie + localStorage, live OS follow in system mode, other tabs follow).
  // The button shows the CHOSEN mode (sun / moon / monitor = follow the system), not the resolved light or dark.
  var THEMES = ["light", "dark", "system"];
  var themeIcon = function (v) { $("#theme").innerHTML = window.icon({ light: "sun", dark: "moon", system: "monitor" }[v] || "monitor"); $("#theme").title = "Theme: " + v; };
  themeIcon(window.themeMode());
  document.addEventListener("hp-theme-change", function (e) { themeIcon(e.detail.mode); });
  $("#theme").onclick = function () { window.applyTheme(THEMES[(THEMES.indexOf(window.themeMode()) + 1) % 3]); };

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

  // breadcrumb follows the pressed tab (the app script sets aria-current on the sidebar links)
  var NAMES = { overview: "Overview", store: "Library", posts: "Posts", videos: "Videos", run: "Run", log: "Log", settings: "Settings" };
  var crumbs = function () {
    var on = $('#tabs [aria-current="page"]'), key = on && on.dataset.page, sub = document.body.dataset.crumb, name = sub || NAMES[key] || "Overview";
    var chev = '<li class="sep" aria-hidden="true">/</li>';
    // a sub-page (a brand) shows Social Autopilot / Overview / <name>: Overview goes back
    $("#crumbs").innerHTML = '<ol><li class="root"><a href="#" id="crumbHome">Social Autopilot</a></li>' + chev + (sub ? '<li><a href="#" id="crumbUp">Overview</a></li>' + chev : "") + '<li><span aria-current="page">' + esc(name) + "</span></li></ol>";
    var home = function (e) { e.preventDefault(); var b = $('#tabs [data-page="overview"]'); if (b) b.click(); else location.href = "/"; };
    $("#crumbHome").onclick = home; if ($("#crumbUp")) $("#crumbUp").onclick = home;
    closeDrawer();
  };
  new MutationObserver(crumbs).observe($("#tabs"), { attributes: true, attributeFilter: ["aria-current"], subtree: true });
  window.saCrumbs = crumbs;
  crumbs();

  // Settings: network access (GET /api/network) and the password (POST /api/password)
  var row = function (label, hint, ctl) { return '<div class="srow"><div class="lab"><b>' + esc(label) + "</b>" + (hint ? "<small>" + esc(hint) + "</small>" : "") + '</div><div class="ctl">' + ctl + "</div></div>"; };
  var failed = function (text) { return '<div class="srow"><span class="status-text" data-state="error">' + esc(text) + "</span></div>"; };
  // Copy: the async clipboard API needs https or localhost, so over the machine's IP it falls back to a hidden textarea.
  function copyText(t) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(t);
    return new Promise(function (ok, no) {
      var a = document.createElement("textarea"); a.value = t; a.setAttribute("readonly", ""); a.style.cssText = "position:fixed;left:-9999px;top:0"; document.body.append(a); a.select();
      var done = false; try { done = document.execCommand("copy"); } catch (e) { /* none */ } a.remove(); done ? ok() : no(new Error("Copy failed"));
    });
  }
  function network() {
    return call("/api/network").then(function (n) {
      var link = function (u) { return '<a class="mono" href="' + esc(u) + '">' + esc(u) + "</a>"; };
      var first = n.primary || (n.urls && n.urls[0]) || "";
      var others = (n.urls || []).filter(function (u) { return u !== first; });
      var main = first ? '<div class="url-copy">' + link(first) + '<button class="btn" type="button" id="saCopyUrl">' + window.icon("copy", "ico") + 'Copy</button></div>' : '<span class="muted">No network address found</span>';
      $("#saNetworkBody").innerHTML =
        row("Mode", "", '<span class="status-text">' + (n.lan ? "Internal network (LAN)" : "This computer only (127.0.0.1)") + "</span>") +
        (n.lan ? row("Address", "", main) : "") +
        (n.lan && others.length ? row("Other addresses", "", '<div class="url-list">' + others.map(link).join("") + "</div>") : "") +
        row("This computer", "", '<div class="url-list">' + link(n.local) + "</div>") +
        row("Port", "", '<span class="mono">' + esc(n.port) + "</span>");
      var b = $("#saCopyUrl"); if (b) b.onclick = function () { copyText(first).then(function () { toast("Address copied."); }, function () { toast("Select the address and copy it by hand.", true); }); };
    }).catch(function (e) { $("#saNetworkBody").innerHTML = failed(e.message); });
  }
  function password() {
    return call("/api/session").then(function (s) {
      $("#saPasswordBody").innerHTML = '<form id="saPwForm" autocomplete="off">' +
        row("Current password", "", '<input class="input" id="saPw0" type="password" autocomplete="current-password" aria-label="Current password">') +
        row("New password", "", '<input class="input" id="saPw1" type="password" autocomplete="new-password" aria-label="New password" placeholder="At least 8 characters">') +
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
