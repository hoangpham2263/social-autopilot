// Default notes for video creation (Videos > Create > Notes). ONE source: the brand's override file (workspace/brands/<id>.json, key video_notes
// { default, collections: { <handle>: note } }), edited in Brand Edit ("Default video notes"), read by the Create tab through GET /api/videos/notes.
// window.createVideoNotes({ getJson, esc }) -> {
//   join(notes, handle)        brand note + collection note, joined by a space
//   autofill({ input, brand, collection })  keeps the Notes field filled: brand change -> reset + refill, collection change -> refill unless the user typed
//   editor: { html(notes, collections), read(root) }   the Brand Edit block
(function () {
  window.createVideoNotes = function ({ getJson, esc }) {
    const clean = (s) => String(s || "").trim();
    const join = (n, handle) => [clean(n && n.default), clean(n && n.collections && handle ? n.collections[handle] : "")].filter(Boolean).join(" ");

    function autofill({ input, brand, collection }) {
      let notes = null, dirty = false, seq = 0;
      input.addEventListener("input", () => { dirty = true; }); // only real typing fires "input"; our own value changes do not
      const fill = () => { if (!dirty) input.value = join(notes, collection()); };
      return {
        isDirty: () => dirty,
        async brandChanged() { // new brand: the new defaults replace whatever was in the field
          const id = brand(), mine = ++seq; dirty = false; notes = null; input.value = "";
          const r = id ? await getJson(`/api/videos/notes?brand=${encodeURIComponent(id)}`).catch(() => null) : null;
          if (mine !== seq || id !== brand()) return;
          notes = r && !r.error ? r.notes : null; fill();
        },
        collectionChanged: fill,
      };
    }

    const editor = {
      html(notes, collections) {
        const n = notes || {}, cols = n.collections || {}, titles = new Map((collections || []).map((c) => [c.handle, c.title]));
        const row = (h, t) => `<div class="slot vn-row" data-handle="${esc(h)}"><span class="src-url" title="${esc(h)}">${esc(titles.get(h) || h)}</span><textarea class="input vn-note" rows="2" maxlength="500" aria-label="Video notes for ${esc(titles.get(h) || h)}">${esc(t)}</textarea><button class="btn vn-del" type="button">Remove</button></div>`;
        const opts = (collections || []).filter((c) => !(c.handle in cols)).map((c) => `<option value="${esc(c.handle)}">${esc(c.title)}</option>`).join("");
        return `<div id="fVideoNotes" class="vn-block"><div class="field wide"><label for="fVnDefault" title="Filled into the Notes field of Videos > Create for this brand.">Default video notes</label><textarea class="input" id="fVnDefault" rows="2" maxlength="500" placeholder="e.g. Warm, playful tone, outdoors">${esc(n.default || "")}</textarea></div>
          <div class="field wide"><span class="label" title="Added after the default notes when that collection is chosen in Videos > Create.">Collection notes</span><div><div id="fVnRows">${Object.entries(cols).map(([h, t]) => row(h, t)).join("")}</div>
          <div class="slot"><select class="select" id="fVnPick" aria-label="Collection"${opts ? "" : " disabled"}>${opts || `<option value="">${collections && collections.length ? "All collections have a note" : "Scan the brand's products in Videos to list collections"}</option>`}</select><button class="btn" type="button" id="fVnAdd"${opts ? "" : " disabled"}>Add</button></div></div></div></div>`;
      },
      bind(root, collections) {
        const titles = new Map((collections || []).map((c) => [c.handle, c.title]));
        root.addEventListener("click", (e) => {
          if (e.target.closest(".vn-del")) { const r = e.target.closest(".vn-row"), h = r.dataset.handle; r.remove(); const sel = root.querySelector("#fVnPick"); if (titles.has(h)) { sel.add(new Option(titles.get(h), h)); sel.disabled = false; root.querySelector("#fVnAdd").disabled = false; } return; }
          if (e.target.id === "fVnAdd") {
            const sel = root.querySelector("#fVnPick"), h = sel.value; if (!h) return;
            root.querySelector("#fVnRows").insertAdjacentHTML("beforeend", `<div class="slot vn-row" data-handle="${esc(h)}"><span class="src-url" title="${esc(h)}">${esc(titles.get(h) || h)}</span><textarea class="input vn-note" rows="2" maxlength="500" aria-label="Video notes for ${esc(titles.get(h) || h)}"></textarea><button class="btn vn-del" type="button">Remove</button></div>`);
            sel.remove(sel.selectedIndex); if (!sel.options.length) { sel.disabled = true; e.target.disabled = true; }
          }
        });
      },
      read(root) {
        const collections = {};
        root.querySelectorAll(".vn-row").forEach((r) => { const t = clean(r.querySelector(".vn-note").value); if (t) collections[r.dataset.handle] = t; });
        return { default: clean(root.querySelector("#fVnDefault").value), collections };
      },
    };
    return { join, autofill, editor };
  };
})();
