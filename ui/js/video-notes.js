// Default notes for video creation. ONE source: the brand's override file (workspace/brands/<id>.json, key video_notes { default, collections: { <handle>: note } }),
// edited in Brand Edit ("Default video notes"). The video's own notes are composed server-side per product when it is queued (scripts/video-notes.mjs); this file is only the Brand Edit block.
// window.createVideoNotes({ getJson, esc }) -> { editor: { html(notes, collections), bind(root, collections), read(root) } }
(function () {
  window.createVideoNotes = function ({ getJson, esc }) {
    const clean = (s) => String(s || "").trim();

    const editor = {
      html(notes, collections) {
        const n = notes || {}, cols = n.collections || {}, titles = new Map((collections || []).map((c) => [c.handle, c.title]));
        const row = (h, t) => `<div class="slot vn-row" data-handle="${esc(h)}"><span class="src-url" title="${esc(h)}">${esc(titles.get(h) || h)}</span><textarea class="input vn-note" rows="2" maxlength="500" aria-label="Video notes for ${esc(titles.get(h) || h)}">${esc(t)}</textarea><button class="btn vn-del" type="button">Remove</button></div>`;
        const opts = (collections || []).filter((c) => !(c.handle in cols)).map((c) => `<option value="${esc(c.handle)}">${esc(c.title)}</option>`).join("");
        return `<div id="fVideoNotes" class="vn-block"><div class="field wide"><label for="fVnMode" title="Core = the SA standard brief. Reelfast defaults = no notes, Reelfast's own Auto style (like RF-0087).">Video notes</label><select class="select" id="fVnMode"><option value="core"${n.mode !== "reelfast_default" ? " selected" : ""}>SA core standard</option><option value="reelfast_default"${n.mode === "reelfast_default" ? " selected" : ""}>Reelfast defaults (no notes)</option></select></div>
          <div class="field wide"><label for="fVnDefault" title="Filled into the Notes field of Videos > Create for this brand.">Default video notes</label><textarea class="input" id="fVnDefault" rows="2" maxlength="500" placeholder="e.g. Warm, playful tone, outdoors">${esc(n.default || "")}</textarea></div>
          <div class="field wide"><label for="fVnVoice" title="Reelfast has no voice setting: this clause at the start of the notes steers it.">Voice</label><div><select class="select" id="fVnVoice"><option value="auto"${n.voice !== "both" && n.voice !== "voiceover" && n.voice !== "none" ? " selected" : ""}>Auto (by style)</option><option value="both"${n.voice === "both" ? " selected" : ""}>Voiceover + talking to camera</option><option value="voiceover"${n.voice === "voiceover" ? " selected" : ""}>Voiceover only</option><option value="none"${n.voice === "none" ? " selected" : ""}>None (no voice clause)</option></select><textarea class="input" id="fVnClause" rows="2" maxlength="500" placeholder="Standard voice text (empty = built-in). {product} = the product name." style="margin-top:.5rem">${esc(n.voice_clause || "")}</textarea></div></div>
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
        return { mode: root.querySelector("#fVnMode").value, default: clean(root.querySelector("#fVnDefault").value), collections, voice: root.querySelector("#fVnVoice").value, voice_clause: clean(root.querySelector("#fVnClause").value) };
      },
    };
    return { editor };
  };
})();

// The notes parts, ONE renderer for the product preview (Create tab) and the video preview (review tabs).
//   vdNotesRows(esc, parts)            -> the label / text rows
//   vdNotesSection(esc, parts, text)   -> the whole section: title, character count, Copy, rows (text only when there are no parts: older videos)
window.vdNotesRows = (esc, parts) => (parts || []).map((x) => `<div class="vd-pv-row"><span class="vd-pv-l">${esc(x.label)}</span><span>${esc(x.text)}</span></div>`).join("");
window.vdNotesSection = (esc, parts, text) => `<section class="vd-pv-s"><h4 class="vd-pv-h">Notes sent to Reelfast <span class="vd-pv-m">${String(text || "").length} characters</span><button class="btn vd-copy" type="button" data-copy="${esc(text || "")}">Copy</button></h4><div class="vd-pv-parts">${(parts || []).length ? window.vdNotesRows(esc, parts) : `<div class="vd-pv-row"><span class="vd-pv-l">Notes</span><span>${esc(text || "-")}</span></div>`}</div></section>`;
document.addEventListener("click", (e) => { const b = e.target.closest(".vd-copy"); if (!b) return; navigator.clipboard?.writeText(b.dataset.copy || "").then(() => { const t = b.textContent; b.textContent = "Copied"; setTimeout(() => { b.textContent = t; }, 1200); }).catch(() => {}); });
