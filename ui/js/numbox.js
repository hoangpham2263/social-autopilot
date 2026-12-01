// Kit number field (Regen ui.js numbox / Product Review): every <input type="number"> gets the kit markup
// span.numbox > input.input[type=number] + span.nbspin > button.up / button.down, also for fields added later.
// The input keeps its id, value, min/max/step, disabled state and events. ONE delegated click handler steps the input
// (stepUp / stepDown honour min / max / step) and fires input + change like typing; the field is read by id as before.
(function () {
  function wrap(input) {
    if (input.dataset.numbox) return;
    input.dataset.numbox = "1";
    input.classList.add("input");
    var box = document.createElement("span");
    box.className = "numbox";
    input.parentNode.insertBefore(box, input);
    box.appendChild(input);
    var spin = document.createElement("span");
    spin.className = "nbspin"; // not "spin": the kit uses that class for its spinner
    spin.innerHTML = '<button type="button" class="up" tabindex="-1" aria-label="+1">' + window.icon("chevronUp") + '</button>' +
      '<button type="button" class="down" tabindex="-1" aria-label="-1">' + window.icon("chevronDown") + '</button>';
    box.appendChild(spin);
    var btns = spin.querySelectorAll("button");
    var sync = function () { btns[0].disabled = btns[1].disabled = input.disabled || input.readOnly; box.classList.toggle("disabled", input.disabled); };
    sync();
    new MutationObserver(sync).observe(input, { attributes: true, attributeFilter: ["disabled", "readonly"] });
  }

  function scan(root) {
    var list = (root.querySelectorAll ? root.querySelectorAll('input[type="number"]') : []);
    for (var i = 0; i < list.length; i++) wrap(list[i]);
    if (root.matches && root.matches('input[type="number"]')) wrap(root);
  }

  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest(".numbox .nbspin button");
    if (!b || b.disabled) return;
    var i = b.closest(".numbox").querySelector("input");
    if (!i || i.disabled || i.readOnly) return;
    try { if (b.classList.contains("up")) i.stepUp(); else i.stepDown(); } catch (x) { /* out of range */ }
    i.dispatchEvent(new Event("input", { bubbles: true })); i.dispatchEvent(new Event("change", { bubbles: true }));
  });

  scan(document);
  new MutationObserver(function (muts) {
    for (var i = 0; i < muts.length; i++) for (var j = 0; j < muts[i].addedNodes.length; j++) { var n = muts[i].addedNodes[j]; if (n.nodeType === 1) scan(n); }
  }).observe(document.documentElement, { childList: true, subtree: true });
})();
