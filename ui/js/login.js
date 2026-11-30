// Login page: POST /api/login (password), then the app. The session token (meta sa-token) is put in the page by the server.
(function () {
  var $ = function (s) { return document.querySelector(s); };
  var token = (document.querySelector('meta[name="sa-token"]') || {}).content || "";
  var lock = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>';
  $("#root").innerHTML = '<main class="login-wrap"><form class="login-card" id="f" autocomplete="on">' +
    '<div class="brand"><span class="brand-tile" aria-hidden="true">' + lock + '</span><strong class="brand-name">Social Autopilot</strong></div>' +
    '<h1 class="sr-only">Sign in</h1>' +
    '<input class="pw-user" type="text" name="username" value="admin" autocomplete="username" tabindex="-1" aria-hidden="true" readonly>' +
    '<label class="field-label" for="pw">Password</label><input class="input" id="pw" name="password" type="password" autocomplete="current-password" aria-describedby="err" aria-invalid="false" required autofocus>' +
    '<p class="err-text" id="err" role="alert" hidden></p>' +
    '<button class="btn" data-variant="default" type="submit" id="go"><span>Sign in</span></button></form></main>';
  // ?next=<path>: where to go after the login. Only a path of this site: one leading "/", no "//", no backslash, no control character.
  // Same-site relative path only: one leading "/", not "//", no backslash, no control character, never back to the login page.
  var next = (function () {
    var n = new URLSearchParams(location.search).get("next") || "";
    if (n[0] !== "/" || n[1] === "/" || n.indexOf("\\") >= 0 || /[\u0000-\u001f\u007f]/.test(n) || /^\/login(?![\w-])/.test(n)) return "/";
    try { if (new URL(n, location.origin).origin !== location.origin) return "/"; } catch (e) { return "/"; }
    return n;
  })();
  $("#f").onsubmit = async function (e) {
    e.preventDefault();
    var b = $("#go"), er = $("#err"), label = b.firstElementChild;
    b.disabled = true; er.hidden = true; $("#pw").setAttribute("aria-invalid", "false"); label.textContent = "Signing in…";
    try {
      var r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json", "x-sa-token": token }, body: JSON.stringify({ password: $("#pw").value }) });
      var j = await r.json().catch(function () { return {}; });
      if (!r.ok) throw new Error(j.error || "");
      location.href = next;
    } catch (x) {
      er.textContent = /many/i.test(x.message) ? "Too many attempts. Wait a minute." : "Wrong password.";
      er.hidden = false; $("#pw").setAttribute("aria-invalid", "true"); b.disabled = false; label.textContent = "Sign in"; $("#pw").focus();
    }
  };
})();
