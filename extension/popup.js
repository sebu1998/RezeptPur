const api = globalThis.browser ?? globalThis.chrome;

const auto = document.getElementById("auto");
const openBtn = document.getElementById("open");
const hint = document.getElementById("hint");

// Gespeicherte Einstellung laden.
(async () => {
  try {
    const s = await api.storage.local.get({ autoOpen: false });
    auto.checked = !!s.autoOpen;
  } catch {}
})();

auto.addEventListener("change", () => {
  try { api.storage.local.set({ autoOpen: auto.checked }); } catch {}
});

openBtn.addEventListener("click", async () => {
  hint.textContent = "";
  try {
    const [tab] = await api.tabs.query({ active: true, currentWindow: true });
    if (!tab) return;
    const res = await api.tabs.sendMessage(tab.id, { type: "rezeptpur-open" });
    if (res && res.ok === false) {
      hint.textContent = "Auf dieser Seite wurde kein Rezept erkannt.";
    } else {
      window.close();
    }
  } catch {
    hint.textContent = "Diese Seite unterstützt die Extension nicht.";
  }
});
