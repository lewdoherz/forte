// Android compatibility for a hosted build without the routine transfer page.
// Use the authenticated sync endpoint. Do not read cookies or persist file data.
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- MainActivity evaluates this function with the configured origin.
function installCatalogImport(origin) {
  "use strict";
  if (window !== window.top || location.origin !== origin || window.__forteCatalogImport) return;
  window.__forteCatalogImport = true;

  const onList = () => location.origin === origin && /^\/routines\/?$/.test(location.pathname);
  const zh = document.documentElement.lang.startsWith("zh");
  const msg = (en, cn) => zh ? cn : en;
  const invalid = msg("Choose a Forte v1 file with built-in exercises only.", "请选择仅含内置动作的 Forte v1 训练计划文件。");
  const offline = msg("Connect and sign in again, then reopen the file.", "请联网并重新登录，然后再次打开文件。");
  const retry = msg("Some changes could not be verified. Reopen the file to check saved routines before retrying.",
    "部分更改无法验证。请重新打开文件检查已保存的计划后重试。");
  const requireValid = ok => { if (!ok) throw new Error(invalid); };

  function fields(value, names) {
    requireValid(value && typeof value === "object" && !Array.isArray(value)
      && Object.keys(value).every(k => names.includes(k)));
  }
  function text(s, max, required = false) {
    if (!required && s === null) return null;
    requireValid(typeof s === "string" && s.length <= max && !s.includes("\0") && (!required || s.trim()));
    return s.trim();
  }
  function count(n) {
    requireValid(n === null || (Number.isInteger(n) && n >= 0 && n <= 2147483647));
    return n;
  }
  function plannedSet(s) {
    fields(s, ["set_type", "reps", "weight_kg", "duration_seconds", "distance_meters", "metrics"]);
    fields(s.metrics, ["floors", "steps"]);
    requireValid(["warmup", "normal", "dropset", "failure"].includes(s.set_type));
    requireValid(s.weight_kg === null || (typeof s.weight_kg === "string" && /^\d{1,4}(\.\d{1,3})?$/.test(s.weight_kg)));
    const metrics = {};
    for (const name of ["floors", "steps"]) {
      if (name in s.metrics) {
        requireValid(s.metrics[name] !== null);
        metrics[name] = count(s.metrics[name]);
      }
    }
    return { set_type: s.set_type, reps: count(s.reps), weight_kg: s.weight_kg,
      duration_seconds: count(s.duration_seconds), distance_meters: count(s.distance_meters), metrics };
  }

  // Build the request from an allowlist. All IDs come from the active catalog
  // or are minted locally, never supplied by the selected document.
  function resolve(file, data) {
    fields(file, ["format", "version", "routines"]);
    requireValid(file.format === "forte.routines" && file.version === 1 &&
      Array.isArray(file.routines) && file.routines.length > 0 && file.routines.length <= 50);
    const catalog = new Map(data.exercises.filter(e => e.is_custom === false).map(e => [e.slug, e]));
    return file.routines.map(r => {
      fields(r, ["title", "notes", "exercises"]);
      requireValid(Array.isArray(r.exercises) && r.exercises.length > 0 && r.exercises.length <= 100);
      const exercises = r.exercises.map(e => {
        fields(e, ["template", "notes", "superset_key", "rest_seconds", "sets"]);
        fields(e.template, ["kind", "slug", "exercise_type"]);
        const entry = catalog.get(e.template.slug);
        requireValid(e.template.kind === "catalog" && entry && entry.exercise_type === e.template.exercise_type);
        requireValid(Array.isArray(e.sets) && e.sets.length <= 50);
        const key = e.superset_key === null ? null : text(e.superset_key, 40, true);
        return { template_id: entry.id, superset_key: key, notes: text(e.notes, 500),
          rest_seconds: count(e.rest_seconds), sets: e.sets.map(plannedSet) };
      });
      return { title: text(r.title, 120, true), notes: text(r.notes, 2000), exercises };
    });
  }

  function signature(r) {
    const groups = new Map();
    return JSON.stringify([r.title, r.notes, r.exercises.map((e, i, all) => {
      const k = e.superset_key;
      const grouped = k && (all[i - 1]?.superset_key === k || all[i + 1]?.superset_key === k);
      if (grouped && !groups.has(k)) groups.set(k, groups.size);
      return [e.template_id, grouped ? groups.get(k) : null, e.rest_seconds, e.notes, e.sets.map(s =>
        [s.set_type, s.reps, s.weight_kg == null ? null : Number(s.weight_kg), s.duration_seconds,
          s.distance_meters, s.metrics?.floors, s.metrics?.steps, s.rep_range_start, s.rep_range_end])];
    })]);
  }
  const options = { credentials: "same-origin", cache: "no-store", redirect: "error" };
  async function bootstrap() {
    if (!onList()) throw new Error(offline);
    const response = await fetch("/api/offline/bootstrap", options);
    if (!response.ok) throw new Error(offline);
    const data = await response.json();
    if (!data.profile?.id || !Array.isArray(data.routines) || !Array.isArray(data.exercises)) throw new Error(offline);
    return data;
  }
  function element(kind, caption = "") {
    const node = document.createElement(kind);
    node.textContent = caption;
    return node;
  }
  function button(label) {
    const b = element("button", label);
    b.type = "button";
    b.style.cssText = "border:1px solid #829d94;border-radius:12px;padding:9px 16px;min-height:44px;font-weight:600";
    return b;
  }

  function mount(anchor) {
    const box = element("section");
    box.id = "forte-catalog-import";
    box.style.cssText = "margin-top:14px;overflow-wrap:anywhere";
    const open = button(msg("Import routines", "导入训练计划"));
    const file = element("input");
    file.type = "file";
    file.accept = ".json,application/json";
    file.hidden = true;
    const status = element("div");
    status.setAttribute("role", "status");
    status.style.marginTop = "8px";
    const review = element("div");
    box.append(open, file, status, review);
    anchor.after(box);
    const here = () => onList() && box.isConnected;
    open.onclick = () => file.click();
    file.onchange = async () => {
      const source = file.files[0];
      file.value = "";
      if (!source || !here() || open.disabled) return;
      open.disabled = true;
      review.replaceChildren();
      status.textContent = msg("Checking file…", "正在检查文件…");
      let parsed, data, inputs;
      try {
        requireValid(source.size > 0 && source.size <= 512 * 1024);
        parsed = JSON.parse(await source.text());
        data = await bootstrap();
        inputs = resolve(parsed, data);
      } catch (e) {
        status.textContent = e.message === invalid || e instanceof SyntaxError ? invalid : offline;
        open.disabled = false;
        return;
      }
      if (!here()) return;

      const owner = data.profile.id;
      const name = data.profile.email || data.profile.displayName;
      const busy = msg("Saving…", "正在保存…");
      const existing = new Set(data.routines.map(signature));
      const submit = button(msg("Import selected", "导入所选计划"));
      const cancel = button(msg("Cancel", "取消"));
      submit.style.cssText += ";background:#13745b;color:white;margin:8px 12px 0 0";
      const checks = inputs.map(r => {
        const line = element("label");
        line.style.cssText = "display:flex;align-items:center;gap:12px;min-height:44px;border-bottom:1px solid #849e983d";
        const check = element("input");
        check.type = "checkbox";
        check.style.cssText = "height:20px;width:20px;accent-color:#13745b";
        const key = signature(r);
        check.disabled = existing.has(key);
        check.checked = !check.disabled;
        existing.add(key);
        const detail = check.disabled ? msg("already included", "已包含") :
          msg(r.exercises.length + " exercises", r.exercises.length + " 个动作");
        line.append(check, element("span", r.title + " · " + detail));
        review.append(line);
        return check;
      });
      function selection() {
        submit.disabled = !checks.some(c => c.checked);
        submit.style.opacity = submit.disabled ? "0.5" : "1";
      }
      checks.forEach(c => { c.onchange = selection; });
      selection();
      status.textContent = msg("Add copies to ", "添加副本至 ") + name;
      const reset = () => { review.replaceChildren(); open.disabled = false; status.textContent = ""; };
      cancel.onclick = reset;
      review.append(submit, cancel);
      submit.onclick = async () => {
        if (!here() || submit.disabled) return;
        const chosen = inputs.filter((_, i) => checks[i].checked);
        if (!chosen.length) return;
        submit.disabled = cancel.disabled = true;
        checks.forEach(c => { c.disabled = true; });
        status.textContent = busy;
        let sent = false;
        try {
          const live = await bootstrap();
          if (!here() || live.profile.id !== owner) throw new Error(offline);
          const known = new Set(live.routines.map(signature));
          let position = live.routines.reduce((n, r) => !r.folder_id ? Math.max(n, r.position + 1) : n, 0);
          const routines = chosen.filter(r => !known.has(signature(r))).map(r => ({
            id: crypto.randomUUID(), op: "upsert", input: { ...r, folder_id: null, position: position++ }
          }));
          if (routines.length) {
            sent = true;
            const response = await fetch("/api/offline/sync", {
              ...options, method: "POST", headers: { "Content-Type": "application/json", "X-Forte-Owner": owner },
              body: JSON.stringify({ routines })
            });
            if (!response.ok) throw new Error(retry);
            const result = await response.json();
            if (!result.ok || !routines.every(r => result.routines.some(x => x.id === r.id && x.ok))) throw new Error(retry);
            const after = await bootstrap();
            if (after.profile.id !== owner || !routines.every(r =>
              after.routines.some(a => a.id === r.id && signature(a) === signature(r.input)))) throw new Error(retry);
          }
          if (here()) location.reload();
        } catch {
          reset();
          status.textContent = sent ? retry : offline;
        }
      };
    };
  }

  // Next.js can enter and leave the list without a document load. Defer to
  // the full web importer as soon as the server supplies its file input.
  function update() {
    const old = document.getElementById("forte-catalog-import");
    if (!onList()) { old?.remove(); return; }
    const link = document.querySelector('main a[href="/routines/new"]');
    if (!link || document.querySelector('main input[type="file"]:not(#forte-catalog-import input)')) {
      old?.remove();
      return;
    }
    if (!old) mount(link.parentElement);
  }
  new MutationObserver(update).observe(document.documentElement, { childList: true, subtree: true });
  update();
}
