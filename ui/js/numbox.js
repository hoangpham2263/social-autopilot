// Small number stepper on every <input type="number"> (same look as Product Review's .numbox), also for fields added later.
// The input keeps its id, value, min/max/step, disabled state and events; the two arrows only call stepUp/stepDown and fire input + change.
(function () {
  function wrap(input) {
    if (input.dataset.numbox) return;
    input.dataset.numbox = "1";
    var box = document.createElement("div");
    box.className = "numbox";
    input.parentNode.insertBefore(box, input);
    box.appendChild(input);
    var spin = document.createElement("div"), up = document.createElement("button"), down = document.createElement("button");
    spin.className = "nbspin"; // not "spin": the kit uses that class for its spinner
    up.type = down.type = "button";
    up.tabIndex = down.tabIndex = -1;
    up.setAttribute("aria-label", "Increase"); down.setAttribute("aria-label", "Decrease");
    up.innerHTML = window.icon("chevronUp"); down.innerHTML = window.icon("chevronDown");
    spin.append(up, down);
    box.appendChild(spin);
    var fire = function () { input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); };
    var step = function (dir) { return function () { if (input.disabled) return; try { dir > 0 ? input.stepUp() : input.stepDown(); } catch (e) { /* out of range */ } fire(); }; };
    up.addEventListener("click", step(1)); down.addEventListener("click", step(-1));
    var sync = function () { up.disabled = down.disabled = input.disabled || input.readOnly; box.classList.toggle("disabled", input.disabled); };
    sync();
    new MutationObserver(sync).observe(input, { attributes: true, attributeFilter: ["disabled", "readonly"] });
  }

  function scan(root) {
    var list = (root.querySelectorAll ? root.querySelectorAll('input[type="number"]') : []);
    for (var i = 0; i < list.length; i++) wrap(list[i]);
    if (root.matches && root.matches('input[type="number"]')) wrap(root);
  }

  scan(document);
  new MutationObserver(function (muts) {
    for (var i = 0; i < muts.length; i++) for (var j = 0; j < muts[i].addedNodes.length; j++) { var n = muts[i].addedNodes[j]; if (n.nodeType === 1) scan(n); }
  }).observe(document.documentElement, { childList: true, subtree: true });
})();
