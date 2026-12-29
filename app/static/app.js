/* CloudShare web client.
   Vanilla ES2020: the deliverable runs inside a slim Python image on an EC2
   host, so there is no bundler and no second build step. Every page shares the
   same primitives below; page-specific blocks run only when their DOM exists. */

(function () {
  "use strict";

  const cfg = window.CLOUDSHARE || {};
  const page = document.body.dataset.page;
  const POLL_MS = 2000;

  const $ = (id) => document.getElementById(id);

  /* ---------- formatting ---------- */

  const fmtBytes = (n) => {
    if (n === null || n === undefined || Number.isNaN(n)) return "—";
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
    return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  };

  const fmtNum = (n) => (n === null || n === undefined ? "—" : new Intl.NumberFormat("ar-EG").format(n));

  const fmtAge = (seconds) => {
    if (seconds === null || seconds === undefined) return "—";
    if (seconds < 1) return "الآن";
    if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)} ث`;
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes} د`;
    return `${Math.floor(minutes / 60)} س`;
  };

  const fmtDate = (iso) => {
    if (!iso) return "—";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "—";
    return date.toLocaleString("ar", { dateStyle: "short", timeStyle: "short" });
  };

  const shortKey = (key) => (key || "").split("/").pop();
  const extOf = (name) => {
    const dot = (name || "").lastIndexOf(".");
    return dot >= 0 ? (name || "").slice(dot).toLowerCase() : "";
  };

  const kindOf = (name) => {
    const ext = extOf(name);
    if (ext === ".pdf") return "pdf";
    if ([".png", ".jpg", ".jpeg", ".webp"].includes(ext)) return "image";
    return "other";
  };

  const ICONS = {
    pdf: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M7 3.5h7l4.5 4.5v12.5H7z"/><path d="M14 3.5V8h4.5"/><path d="M9.8 17.4v-4.6h1.4a1.55 1.55 0 010 3.1H9.8"/></svg>',
    image: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><rect x="3.5" y="5" width="17" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="M4.5 17l4.2-4.4 3.3 3 2.6-2.4 4.4 4.2"/></svg>',
    other: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M7 3.5h7l4.5 4.5v12.5H7z"/><path d="M14 3.5V8h4.5"/><path d="M10 13h5M10 16.5h5"/></svg>',
    check: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12.5l4.2 4.2L19 7"/></svg>',
    alert: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 4.5l8 14H4z"/><path d="M12 10v4M12 16.6v.4"/></svg>',
  };

  function fileIcon(name, extraClass) {
    const kind = kindOf(name);
    const span = document.createElement("span");
    span.className = `file-ico is-${kind}${extraClass ? " " + extraClass : ""}`;
    span.innerHTML = ICONS[kind];
    return span;
  }

  /* ---------- toasts ---------- */

  const toastHost = $("toasts");

  function toast(kind, title, message) {
    if (!toastHost) return;
    const node = document.createElement("div");
    node.className = `toast is-${kind}`;
    node.setAttribute("role", kind === "err" ? "alert" : "status");
    node.innerHTML = `<span>${ICONS[kind === "ok" ? "check" : "alert"]}</span>`;
    const body = document.createElement("div");
    const strong = document.createElement("strong");
    strong.textContent = title;
    body.append(strong);
    if (message) {
      const span = document.createElement("span");
      span.textContent = message;
      body.append(span);
    }
    node.append(body);
    toastHost.append(node);
    window.setTimeout(() => {
      node.classList.add("is-out");
      window.setTimeout(() => node.remove(), 220);
    }, kind === "err" ? 7000 : 4200);
  }

  /* ---------- transport ---------- */

  async function getJSON(url) {
    const response = await fetch(url, { headers: { Accept: "application/json" } });
    let body = null;
    try {
      body = await response.json();
    } catch (error) {
      body = null;
    }
    return { ok: response.ok, status: response.status, body };
  }

  /* ---------- sidebar ---------- */

  function initSidebar() {
    const toggle = $("sidebar-toggle");
    const sidebar = $("sidebar");
    const backdrop = $("backdrop");
    if (!toggle || !sidebar) return;

    const close = () => {
      sidebar.classList.remove("is-open");
      if (backdrop) backdrop.hidden = true;
      toggle.setAttribute("aria-expanded", "false");
    };
    const open = () => {
      sidebar.classList.add("is-open");
      if (backdrop) backdrop.hidden = false;
      toggle.setAttribute("aria-expanded", "true");
    };

    toggle.addEventListener("click", () => {
      if (sidebar.classList.contains("is-open")) close();
      else open();
    });
    if (backdrop) backdrop.addEventListener("click", close);
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") close();
    });
  }

  /* ---------- shared cluster chrome ---------- */

  function dotClass(reachable, isLeader) {
    if (!reachable) return "dot is-bad";
    return isLeader ? "dot is-ok" : "dot is-warn";
  }

  function renderStorage(storage) {
    const connected = Boolean(storage && storage.connected);
    const text = connected ? "متصل" : "غير متاح";
    for (const [dot, label] of [
      [$("storage-dot"), $("storage-text")],
      [$("storage-dot-top"), $("storage-text-top")],
    ]) {
      if (dot) dot.className = `dot ${connected ? "is-ok" : "is-bad"}`;
      if (label) label.textContent = text;
    }
    const bucket = $("storage-bucket");
    if (bucket) {
      bucket.textContent = (storage && storage.bucket) || cfg.bucket || "—";
      bucket.title = bucket.textContent;
    }
    const dash = $("dash-storage");
    if (dash) {
      dash.innerHTML = `<span class="badge ${connected ? "is-ok" : "is-bad"}">${connected ? "متصل" : "غير متاح"}</span>`;
    }
    const cred = $("cred-source");
    if (cred && storage) {
      const source = storage.credential_source || "unknown";
      const labels = {
        "instance-role": "دور EC2 (instance profile)",
        "custom-endpoint": "نقطة نهاية محلية",
        "provider-chain": "سلسلة boto3 الافتراضية",
        unknown: "غير معروف",
        unavailable: "غير متاح",
      };
      cred.textContent = labels[source] || source;
    }
    const reason = $("m-storage-reason");
    if (reason) reason.textContent = connected ? "جاهز للاستخدام" : `السبب: ${storage.reason || "غير معروف"}`;
    const badge = $("m-storage");
    if (badge) {
      badge.innerHTML = `<span class="badge ${connected ? "is-ok" : "is-bad"}">${connected ? "متصل" : "غير متاح"}</span>`;
    }
    const endpoint = $("dash-endpoint");
    if (endpoint && storage && storage.endpoint) endpoint.textContent = storage.endpoint;
  }

  function renderLeaderChip(cluster) {
    const value = $("leader-chip-value");
    const leader = cluster && cluster.local && cluster.local.leader_id;
    if (value) value.textContent = leader || "—";
    const hero = $("hero-leader");
    if (hero) hero.textContent = leader || "—";
    const heroStatus = $("hero-status");
    if (heroStatus && cluster) {
      heroStatus.textContent = cluster.split_brain
        ? "انقسام"
        : cluster.single_node
          ? "عقدة واحدة"
          : "متزامن";
    }
  }

  function renderNodeList(container, nodes, leaderId, options) {
    if (!container) return;
    const settings = options || {};
    container.replaceChildren();
    const ordered = [...nodes].sort((a, b) => (b.priority || 0) - (a.priority || 0));

    for (const node of ordered) {
      const isLeader = node.reachable && node.node_id === leaderId;
      const card = document.createElement("div");
      card.className = `node${isLeader ? " is-leader" : ""}${node.reachable ? "" : " is-dead"}`;

      const dot = document.createElement("span");
      dot.className = dotClass(node.reachable, isLeader);

      const main = document.createElement("div");
      main.className = "node-main";
      const name = document.createElement("span");
      name.className = "node-name mono";
      name.textContent = node.node_id || "—";
      main.append(name);

      if (node.is_local) {
        const self = document.createElement("span");
        self.className = "badge";
        self.textContent = "هذه العقدة";
        main.append(self);
      }
      const roleBadge = document.createElement("span");
      roleBadge.className = `badge ${isLeader ? "is-leader" : node.reachable ? "" : "is-bad"}`;
      roleBadge.textContent = isLeader
        ? "القائد (coordinator)"
        : node.reachable
          ? node.role === "candidate"
            ? "مرشّحة"
            : "تابعة"
          : "غير متاحة";
      main.append(roleBadge);

      const meta = document.createElement("p");
      meta.className = "node-meta";
      const bits = [`أولوية ${node.priority ?? "?"}`];
      if (node.term !== null && node.term !== undefined) bits.push(`دورة ${node.term}`);
      if (settings.showHeartbeat) bits.push(`نبضة ${fmtAge(node.heartbeat_age_seconds)}`);
      if (!node.reachable) bits.push("لا استجابة");
      meta.textContent = bits.join(" · ");
      main.append(meta);

      const side = document.createElement("span");
      side.className = "mono muted";
      side.textContent = node.election_state && node.election_state !== "unknown" ? node.election_state : "";

      card.append(dot, main, side);
      container.append(card);
    }
  }

  function renderLog(container, messages) {
    if (!container) return;
    container.replaceChildren();
    if (!messages || !messages.length) {
      const item = document.createElement("li");
      const detail = document.createElement("span");
      detail.className = "detail";
      detail.textContent = "لا رسائل تنسيق بعد.";
      item.append(detail);
      container.append(item);
      return;
    }
    for (const message of messages) {
      const item = document.createElement("li");
      item.dataset.kind = message.kind;
      const kind = document.createElement("span");
      kind.className = "kind";
      kind.textContent = message.kind;
      const detail = document.createElement("span");
      detail.className = "detail";
      detail.textContent = `${message.sender} → ${message.recipient}${message.detail ? ` · ${message.detail}` : ""}`;
      const at = document.createElement("span");
      at.className = "at";
      at.textContent = message.at ? new Date(message.at * 1000).toLocaleTimeString("ar", { hour12: false }) : "";
      item.append(kind, detail, at);
      container.append(item);
    }
  }

  /* ---------- dashboard ---------- */

  function renderRecent(objects) {
    const body = $("recent-body");
    if (!body) return;
    body.replaceChildren();
    if (!objects.length) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 5;
      cell.className = "cell-empty";
      cell.textContent = "لا ملفات في المخزن بعد — ابدأ بالرفع.";
      row.append(cell);
      body.append(row);
      return;
    }
    for (const object of objects.slice(0, 6)) {
      const row = document.createElement("tr");
      const file = document.createElement("td");
      const wrap = document.createElement("div");
      wrap.className = "file-cell";
      wrap.append(fileIcon(object.key));
      const meta = document.createElement("div");
      meta.className = "file-meta";
      const name = document.createElement("span");
      name.className = "file-name";
      name.textContent = object.display_name || shortKey(object.key);
      name.title = object.display_name || object.key;
      meta.append(name);
      if (object.notes) {
        const note = document.createElement("span");
        note.className = "file-note";
        note.textContent = `📝 ${object.notes}`;
        note.title = object.notes;
        meta.append(note);
      }
      wrap.append(meta);
      file.append(wrap);

      const type = document.createElement("td");
      type.textContent = extOf(object.key).replace(".", "").toUpperCase() || "—";
      const size = document.createElement("td");
      size.className = "num";
      size.textContent = fmtBytes(object.size_bytes);
      const when = document.createElement("td");
      when.className = "muted";
      when.textContent = fmtDate(object.last_modified);
      const link = document.createElement("td");
      if (object.download_url) {
        const anchor = document.createElement("a");
        anchor.href = object.download_url;
        anchor.target = "_blank";
        anchor.rel = "noopener";
        anchor.textContent = "فتح";
        link.append(anchor);
      } else {
        link.className = "muted";
        link.textContent = "—";
      }
      row.append(file, type, size, when, link);
      body.append(row);
    }
  }

  function renderTypeMeter(byType, total) {
    for (const key of ["pdf", "image", "other"]) {
      const fill = document.querySelector(`[data-fill="${key}"]`);
      const count = document.querySelector(`[data-count="${key}"]`);
      const value = (byType && byType[key]) || 0;
      if (fill) fill.style.width = total ? `${Math.max(3, (value / total) * 100)}%` : "0";
      if (count) count.textContent = fmtNum(value);
    }
  }

  async function loadDashboard() {
    const { ok, body } = await getJSON("/api/dashboard");
    if (!ok || !body) {
      toast("err", "تعذّر تحميل اللوحة", "لم تستجب العقدة بالبيانات المطلوبة.");
      return;
    }
    const inv = body.inventory || {};
    const metrics = body.metrics || {};

    const files = $("stat-files");
    if (files) files.textContent = inv.ok ? fmtNum(inv.count) : "—";
    const filesFoot = $("stat-files-foot");
    if (filesFoot) {
      filesFoot.textContent = inv.ok ? `في ${inv.bucket || "المخزن"}` : `المخزن غير متاح (${inv.reason || "خطأ"})`;
    }

    const bytes = $("stat-bytes");
    if (bytes) bytes.textContent = inv.ok ? fmtBytes(inv.total_bytes) : "—";
    const bytesFoot = $("stat-bytes-foot");
    if (bytesFoot) {
      bytesFoot.textContent = inv.ok && body.max_upload_bytes
        ? `${(body.used_ratio * 100).toFixed(1)}% من حد ${fmtBytes(body.max_upload_bytes)}`
        : "إجمالي أحجام الكائنات";
    }

    const okCount = $("stat-ok");
    if (okCount) okCount.textContent = fmtNum(metrics.successes || 0);
    const failCount = $("stat-fail");
    if (failCount) failCount.textContent = fmtNum(metrics.failures || 0);
    const failFoot = $("stat-fail-foot");
    if (failFoot) {
      const codes = Object.keys(metrics.failures_by_code || {});
      failFoot.textContent = codes.length ? codes.slice(0, 2).join(" · ") : "لا عمليات مرفوضة";
    }

    renderRecent(inv.objects || []);
    renderTypeMeter(body.by_type, inv.count || 0);
    renderStorage(body.storage);
    renderLeaderChip(body.cluster);

    const cluster = body.cluster || {};
    const leader = cluster.local ? cluster.local.leader_id : null;
    renderNodeList($("dashboard-nodes"), cluster.nodes || [], leader, {});

    const dashLeader = $("dash-leader");
    if (dashLeader) dashLeader.textContent = leader || "—";
    const dashTerm = $("dash-term");
    if (dashTerm) dashTerm.textContent = cluster.local ? cluster.local.term : "—";
    const dashHeartbeat = $("dash-heartbeat");
    if (dashHeartbeat) dashHeartbeat.textContent = fmtAge(cluster.local ? cluster.local.heartbeat_age_seconds : null);

    const footer = $("footer-status");
    if (footer) {
      footer.textContent = cluster.split_brain
        ? "تحذير: عقدتان تعلنان القيادة — راجع الاتصال"
        : `تم التحديث ${new Date().toLocaleTimeString("ar", { hour12: false })} · ${cluster.single_node ? "عقدة واحدة" : "عقدتان"}`;
    }
  }

  /* ---------- upload ---------- */

  const ERROR_TEXT = {
    invalid_name: "اسم الملف غير صالح. أعد تسميته وحاول مرة أخرى.",
    unsupported_type: "نوع الملف غير مدعوم. المسموح: PDF وPNG وJPG وJPEG وWebP وTXT وCSV وJSON وMD وZIP وDOCX.",
    empty_file: "الملف فارغ (0 بايت)، لا يوجد ما يُرفع.",
    too_large: `حجم الملف يتجاوز الحد المسموح (${cfg.maxUploadMb || 25} م.ب).`,
    content_mismatch: "محتوى الملف لا يطابق امتداده — يبدو أنه أُعيدت تسميته.",
    corrupted_file: "ملف PDF تالف أو غير مكتمل ولا يمكن قبوله.",
    missing_file: "لم يصل أي ملف إلى الخادم.",
    verification_failed: "تم الرفع لكن فحص الحجم في S3 لم يطابق.",
    notes_too_long: `الملاحظات طويلة جداً — الحد ${cfg.maxNotesLength || 500} حرفاً.`,
  };

  const STORAGE_TEXT = {
    connectivity: "تعذّر الوصول إلى S3. تحقق من الشبكة وأعد المحاولة.",
    no_credentials: "لا توجد بيانات اعتماد صالحة. تحقق من دور EC2 المرفق.",
    bucket_missing: "المخزن غير موجود. تحقق من قيمة S3_BUCKET.",
    access_denied: "دور EC2 لا يملك صلاحية على هذا المخزن. راجع سياسة IAM.",
    unknown: "التخزين غير متاح مؤقتاً. أعد المحاولة.",
  };

  /* Real MIME type from the extension — the browser's claim is displayed but
     never trusted. Mirrors ALLOWED_CONTENT_TYPES on the server. */
  const MIME_BY_EXT = {
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".txt": "text/plain",
    ".csv": "text/csv",
    ".json": "application/json",
    ".md": "text/markdown",
    ".zip": "application/zip",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  };

  const KIND_LABEL = {
    pdf: "مستند PDF",
    image: "صورة",
    other: "ملف",
  };

  const fmtDateTime = (date) => {
    if (!date || Number.isNaN(date.getTime())) return "—";
    return date.toLocaleString("ar", {
      dateStyle: "medium",
      timeStyle: "medium",
      hour12: false,
    });
  };

  const fmtDims = (dims) => (dims && dims.width && dims.height ? `${dims.width} × ${dims.height} px` : "—");

  /* Magic bytes: the same signatures the server validates. Detecting them here
     lets the information card flag "content mismatch" before the upload. */
  async function sniffFileFamily(file) {
    const sample = await file.slice(0, 1024).arrayBuffer();
    const bytes = new Uint8Array(sample);
    const starts = (sig, offset) => sig.every((byte, index) => bytes[(offset || 0) + index] === byte);
    if (starts([0x25, 0x50, 0x44, 0x46, 0x2d])) return "pdf";
    if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
    if (starts([0xff, 0xd8, 0xff])) return "jpeg";
    if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return "webp";
    if (starts([0x50, 0x4b, 0x03, 0x04]) || starts([0x50, 0x4b, 0x05, 0x06]) || starts([0x50, 0x4b, 0x07, 0x08])) return "zip";
    return null;
  }

  const SIGNATURE_FAMILY = {
    ".pdf": "pdf",
    ".png": "png",
    ".jpg": "jpeg",
    ".jpeg": "jpeg",
    ".webp": "webp",
    ".zip": "zip",
    ".docx": "zip",
  };

  function initUpload() {
    const dropzone = $("dropzone");
    const input = $("file-input");
    if (!dropzone || !input) return;

    const card = $("file-card");
    const preview = $("fc-preview");
    const thumb = $("fc-thumb");
    const icon = $("fc-icon");
    const nameEl = $("fc-name");
    const kindEl = $("fc-kind");
    const extEl = $("fc-ext");
    const statusEl = $("fc-status");
    const errorBox = $("fc-error");
    const errorText = $("fc-error-text");
    const fullName = $("fc-fullname");
    const typeEl = $("fc-type");
    const ext2El = $("fc-extension");
    const sizeEl = $("fc-size");
    const selectedEl = $("fc-selected");
    const dimsRow = $("fc-dims-row");
    const dimsEl = $("fc-dims");
    const mimeEl = $("fc-mime");
    const stateEl = $("fc-state");
    const notesInput = $("file-notes");
    const notesCount = $("notes-count");
    const clearBtn = $("clear-file");
    const startBtn = $("start-upload");
    const uploadBox = $("upload-progress");
    const uploadName = $("upl-progress-name");
    const uploadPct = $("upl-progress-pct");
    const progress = $("progress");
    const bar = $("progress-bar");
    const progressText = $("progress-text");
    const successCard = $("success-card");
    const history = $("upload-history");
    const maxNotes = cfg.maxNotesLength || 500;

    let pending = null;
    let pendingInfo = null;
    let busy = false;
    let previewUrl = null;
    let infoToken = 0;

    const setBusy = (value) => {
      busy = value;
      if (startBtn) startBtn.disabled = value;
      if (clearBtn) clearBtn.disabled = value;
      if (notesInput) notesInput.disabled = value;
      dropzone.classList.toggle("is-busy", value);
      if (startBtn) startBtn.innerHTML = value ? "جارٍ الرفع…" : `${iconSvg()} رفع الملف إلى السحابة`;
    };

    const iconSvg = () =>
      '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5"/><path d="M4 15v3a2.5 2.5 0 002.5 2.5h11A2.5 2.5 0 0020 18v-3"/></svg>';

    const releasePreview = () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
        previewUrl = null;
      }
      if (thumb) thumb.removeAttribute("src");
      if (preview) preview.hidden = true;
    };

    const resetProgress = () => {
      if (uploadBox) uploadBox.hidden = true;
      if (progress) progress.hidden = true;
      if (progressText) progressText.hidden = true;
      if (bar) bar.style.width = "0%";
      if (progress) progress.setAttribute("aria-valuenow", "0");
    };

    const resetSuccess = () => {
      if (successCard) successCard.hidden = true;
    };

    const setStatus = (state, text) => {
      if (statusEl) {
        statusEl.className = `badge ${state}`;
        statusEl.textContent = text;
      }
      if (stateEl) {
        stateEl.textContent = text;
      }
    };

    const setProblem = (message) => {
      if (errorBox) {
        errorBox.hidden = !message;
        errorBox.classList.toggle("is-bad", Boolean(message));
      }
      if (errorText) errorText.textContent = message || "";
    };

    const markInvalid = (message) => {
      pendingInfo = { ...(pendingInfo || {}), valid: false, problem: message };
      setStatus("is-bad", "غير صالح");
      setProblem(message);
      if (startBtn) startBtn.disabled = true;
    };

    const updateNotesCount = () => {
      if (!notesCount || !notesInput) return;
      notesCount.textContent = `${notesInput.value.length} / ${maxNotes}`;
    };

    /* Client-side pre-check: mirrors the server's validators so the card can show
       a clear Arabic reason immediately. The server re-validates every byte. */
    const validateSelection = async (file, token) => {
      const ext = extOf(file.name);
      const allowed = cfg.allowedExtensions || [".pdf", ".png", ".jpg", ".jpeg"];
      const mime = MIME_BY_EXT[ext] || file.type || "application/octet-stream";

      if (!file.name || !file.name.trim()) return "اسم الملف غير صالح.";
      if (!allowed.includes(ext)) {
        return `نوع الملف غير مدعوم (${ext || "بدون امتداد"}). المسموح: ${allowed.join(" ")}`;
      }
      if (!file.size) return ERROR_TEXT.empty_file;
      if (file.size > (cfg.maxUploadBytes || (cfg.maxUploadMb || 25) * 1024 * 1024)) {
        return ERROR_TEXT.too_large;
      }

      const expected = SIGNATURE_FAMILY[ext];
      let family = null;
      try {
        family = await sniffFileFamily(file);
      } catch (error) {
        family = null;
      }
      if (token !== infoToken) return null; // a newer selection superseded this one
      if (expected && family !== expected) {
        return ERROR_TEXT.content_mismatch;
      }
      if (!expected) {
        // Text formats: NUL bytes mean the content is binary, not text.
        try {
          const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
          if (head.includes(0)) return ERROR_TEXT.content_mismatch;
        } catch (error) {
          /* unreadable sample: the server remains the authority */
        }
      }
      return null;
    };

    const fillCard = async (file) => {
      pending = file;
      pendingInfo = { file, valid: false, dims: null, mime: null, ext: extOf(file.name), kind: kindOf(file.name) };
      const token = ++infoToken;
      const selectedAt = new Date();

      setProblem("");
      resetProgress();
      resetSuccess();
      updateNotesCount();

      const kind = kindOf(file.name);
      const ext = extOf(file.name);
      const extLabel = (ext.replace(".", "") || "—").toUpperCase();
      const mime = MIME_BY_EXT[ext] || file.type || "application/octet-stream";
      pendingInfo.mime = mime;

      if (card) card.hidden = false;
      if (nameEl) nameEl.textContent = file.name;
      if (fullName) fullName.textContent = file.name;
      if (kindEl) kindEl.textContent = KIND_LABEL[kind] || "ملف";
      if (extEl) extEl.textContent = extLabel;
      if (ext2El) ext2El.textContent = extLabel;
      if (typeEl) typeEl.textContent = KIND_LABEL[kind] || "ملف";
      if (sizeEl) sizeEl.textContent = `${fmtBytes(file.size)} (${fmtNum(file.size)} بايت)`;
      if (selectedEl) selectedEl.textContent = fmtDateTime(selectedAt);
      if (mimeEl) mimeEl.textContent = `${mime}${file.type && file.type !== mime ? ` · المتصفح: ${file.type}` : ""}`;

      // Preview: a real thumbnail for images, an icon for documents.
      releasePreview();
      if (kind === "image") {
        if (preview) preview.hidden = false;
        if (icon) icon.hidden = true;
        previewUrl = URL.createObjectURL(file);
        thumb.src = previewUrl;
        thumb.onerror = () => {
          if (preview) preview.hidden = true;
          if (icon) icon.hidden = false;
        };
      } else if (icon) {
        icon.hidden = false;
        icon.className = `file-ico is-${kind}`;
        icon.innerHTML = ICONS[kind] || ICONS.other;
      }

      if (dimsRow) dimsRow.hidden = true;
      if (dimsEl) dimsEl.textContent = "—";
      if (kind === "image") {
        const image = new Image();
        image.onload = () => {
          if (token !== infoToken) return;
          const dims = { width: image.naturalWidth, height: image.naturalHeight };
          pendingInfo.dims = dims;
          if (dimsRow) dimsRow.hidden = false;
          if (dimsEl) dimsEl.textContent = fmtDims(dims);
        };
        image.src = previewUrl;
      }

      setStatus("is-info", "جارٍ التحقق…");
      if (startBtn) startBtn.disabled = true;

      const problem = await validateSelection(file, token);
      if (token !== infoToken) return;
      if (problem) {
        markInvalid(problem);
        return;
      }
      if (startBtn) startBtn.disabled = false;
      setStatus("is-ok", "جاهز للرفع");
      pendingInfo.valid = true;
      pendingInfo.selectedAt = selectedAt.toISOString();
    };

    const clearSelected = () => {
      infoToken += 1;
      pending = null;
      pendingInfo = null;
      input.value = "";
      if (card) card.hidden = true;
      releasePreview();
      setProblem("");
      resetProgress();
      if (startBtn) startBtn.disabled = true;
      updateNotesCount();
      if (notesInput) notesInput.value = "";
    };

    const addHistory = (entry) => {
      if (!history) return;
      const existing = history.querySelector(".empty-state");
      if (existing) existing.remove();
      const row = document.createElement("div");
      row.className = "selected";
      row.style.marginTop = "0";
      row.style.marginBottom = "8px";
      row.append(fileIcon(entry.name));
      const body = document.createElement("div");
      body.className = "selected-body";
      const name = document.createElement("p");
      name.className = "selected-name";
      name.textContent = entry.name;
      const meta = document.createElement("p");
      meta.className = "selected-size";
      meta.textContent = `${fmtBytes(entry.size)} · ${entry.node || cfg.nodeId}${entry.notes ? " · " + entry.notes : ""}`;
      body.append(name, meta);
      row.append(body);
      const badge = document.createElement("span");
      badge.className = `badge ${entry.ok ? "is-ok" : "is-bad"}`;
      badge.textContent = entry.ok ? "نجح" : "فشل";
      row.append(badge);
      history.prepend(row);
    };

    const showSuccess = (body, file) => {
      if (!successCard) return;
      successCard.hidden = false;
      $("p-name").textContent = body.display_name || file.name;
      $("p-type").textContent = `${KIND_LABEL[kindOf(file.name)] || "ملف"} · ${body.content_type}`;
      $("p-size").textContent = `${fmtBytes(body.size_bytes)} (${fmtNum(body.size_bytes)} بايت)`;
      const notes = $("p-notes");
      notes.textContent = body.notes ? body.notes : "لا ملاحظات";
      notes.className = body.notes ? "" : "muted";
      $("p-bucket").textContent = body.bucket || "—";
      $("p-key").textContent = body.object_key || "—";
      $("p-node").textContent = body.node || "—";
      $("p-etag").textContent = body.etag || "—";
      const verified = $("p-verified");
      if (verified) {
        verified.className = `badge ${body.verified_in_s3 ? "is-ok" : "is-bad"}`;
        verified.innerHTML = `${body.verified_in_s3 ? ICONS.check : ICONS.alert} ${
          body.verified_in_s3 ? "موجود في S3 (مطابقة head_object)" : "لم يُتحقق"
        }`;
      }
      const link = $("p-link");
      const linkRow = $("p-link-row");
      if (body.download_url) {
        linkRow.hidden = false;
        link.href = body.download_url;
      } else {
        linkRow.hidden = true;
      }
      const sub = $("success-sub");
      if (sub) {
        sub.textContent = body.metadata_saved
          ? "تم الحفظ والتحقق من الكائن، وحُفظت الملاحظات مع سجل الرفع."
          : "تم الحفظ والتحقق من الكائن داخل Amazon S3.";
      }
    };

    const upload = (file) => {
      if (busy) {
        toast("warn", "رفع قيد التنفيذ", "انتظر انتهاء العملية الحالية قبل إرسال ملف آخر.");
        return;
      }
      if (!file || !pendingInfo) return;
      if (!pendingInfo.valid) {
        toast("err", "ملف مرفوض", pendingInfo.problem || "الملف لم يجتز التحقق.");
        return;
      }
      const notes = notesInput ? notesInput.value.trim() : "";
      if (notes.length > maxNotes) {
        toast("err", "ملاحظات طويلة", ERROR_TEXT.notes_too_long);
        return;
      }

      const data = new FormData();
      data.append("file", file, file.name);
      data.append("notes", notes);
      if (pendingInfo.selectedAt) data.append("selected_at", pendingInfo.selectedAt);
      if (pendingInfo.dims) {
        data.append("image_dimensions", JSON.stringify(pendingInfo.dims));
      }

      setBusy(true);
      resetSuccess();
      setProblem("");
      resetProgress();
      if (uploadBox) uploadBox.hidden = false;
      if (progress) {
        progress.hidden = false;
        progress.setAttribute("aria-valuenow", "0");
      }
      if (bar) bar.style.width = "0%";
      if (uploadName) uploadName.textContent = file.name;
      if (uploadPct) uploadPct.textContent = "0%";
      if (progressText) {
        progressText.hidden = false;
        progressText.textContent = `جارٍ رفع ${file.name}…`;
      }
      setStatus("is-info", "جارٍ الرفع…");

      const request = new XMLHttpRequest();
      request.open("POST", "/upload");
      request.responseType = "json";
      request.setRequestHeader("Accept", "application/json");

      request.upload.addEventListener("progress", (event) => {
        if (!event.lengthComputable) return;
        const percent = Math.round((event.loaded / event.total) * 100);
        if (bar) bar.style.width = `${percent}%`;
        if (progress) progress.setAttribute("aria-valuenow", String(percent));
        if (uploadPct) uploadPct.textContent = `${percent}%`;
        if (progressText) progressText.textContent = `جارٍ الرفع ${percent}% — ${file.name}`;
      });

      request.addEventListener("load", () => {
        setBusy(false);
        const body = request.response || {};

        if (request.status === 200 && body.verified_in_s3) {
          if (bar) bar.style.width = "100%";
          if (progress) progress.setAttribute("aria-valuenow", "100");
          if (uploadPct) uploadPct.textContent = "100%";
          if (progressText) {
            progressText.textContent = `تم الحفظ والتحقق في ${body.bucket} — ${fmtBytes(body.size_bytes)}`;
          }
          showSuccess(body, file);
          toast("ok", "تم رفع الملف بنجاح", `${body.display_name || file.name} مخزَّن ومتحقَّق منه في S3.`);
          addHistory({
            name: body.display_name || file.name,
            size: body.size_bytes,
            ok: true,
            node: body.node,
            notes: body.notes,
          });
          infoToken += 1;
          pending = null;
          pendingInfo = null;
          input.value = "";
          if (card) card.hidden = true;
          releasePreview();
          if (notesInput) notesInput.value = "";
          updateNotesCount();
          if (startBtn) startBtn.disabled = true;
          loadDashboard();
          return;
        }

        let message;
        if (request.status === 400) {
          message = ERROR_TEXT[body.code] || body.detail || "الملف لم يجتز التحقق.";
        } else if (request.status === 503) {
          message = STORAGE_TEXT[body.reason] || body.detail || "التخزين غير متاح.";
        } else if (request.status === 413) {
          message = ERROR_TEXT.too_large;
        } else {
          message = body.detail || body.error || `استجابة غير متوقعة (${request.status}).`;
        }
        if (progressText) {
          progressText.hidden = false;
          progressText.textContent = message;
        }
        setStatus("is-bad", "فشل الرفع");
        setProblem(message);
        toast("err", "فشل الرفع", message);
        addHistory({ name: file.name, size: file.size, ok: false });
      });

      request.addEventListener("error", () => {
        setBusy(false);
        setStatus("is-bad", "فشل الرفع");
        setProblem("خطأ في الشبكة — لم تستجب العقدة. تحقق من تشغيل الحاوية.");
        toast("err", "خطأ في الشبكة", "لم تستجب العقدة. تحقق من تشغيل الحاوية.");
        addHistory({ name: file.name, size: file.size, ok: false });
      });

      request.addEventListener("abort", () => setBusy(false));
      request.send(data);
    };

    dropzone.addEventListener("click", () => {
      if (!busy) input.click();
    });
    dropzone.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        if (!busy) input.click();
      }
    });

    input.addEventListener("change", () => {
      const file = input.files && input.files[0];
      if (file) fillCard(file);
    });

    if (clearBtn) clearBtn.addEventListener("click", () => { if (!busy) clearSelected(); });
    if (startBtn) startBtn.addEventListener("click", () => pending && upload(pending));
    if (notesInput) {
      notesInput.addEventListener("input", updateNotesCount);
    }

    for (const type of ["dragenter", "dragover"]) {
      dropzone.addEventListener(type, (event) => {
        event.preventDefault();
        if (!busy) dropzone.classList.add("is-over");
      });
    }
    for (const type of ["dragleave", "dragend"]) {
      dropzone.addEventListener(type, (event) => {
        event.preventDefault();
        dropzone.classList.remove("is-over");
      });
    }
    const acceptDrop = (event) => {
      event.preventDefault();
      dropzone.classList.remove("is-over");
      if (busy) return;
      const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
      if (!file) return;
      fillCard(file);
    };
    dropzone.addEventListener("drop", acceptDrop);

    // Drop anywhere on the page is a common expectation on an upload screen.
    document.addEventListener("dragover", (event) => event.preventDefault());
    document.addEventListener("drop", (event) => {
      if (dropzone.contains(event.target)) return;
      acceptDrop(event);
    });

    updateNotesCount();
  }

  /* ---------- files page ---------- */

  async function loadFiles() {
    const body = $("files-body");
    if (!body) return;
    const { ok, status, body: payload } = await getJSON("/api/objects?refresh=" + (loadFiles.force ? "1" : "0"));
    loadFiles.force = false;
    const count = $("files-count");

    if (!ok || !payload || !payload.ok) {
      const reason = (payload && payload.reason) || `HTTP ${status}`;
      body.replaceChildren();
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 5;
      cell.className = "cell-empty";
      cell.textContent = `تعذّرت قراءة المخزن (${reason}). تحقق من الاتصال وS3_BUCKET.`;
      row.append(cell);
      body.append(row);
      if (count) count.textContent = "غير متاح";
      return;
    }

    if (count) count.textContent = `${fmtNum(payload.count)} ملف · ${fmtBytes(payload.total_bytes)}`;
    body.replaceChildren();

    if (!payload.objects.length) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 5;
      cell.className = "cell-empty";
      cell.textContent = "لا ملفات بعد. ابدأ من صفحة رفع الملفات.";
      row.append(cell);
      body.append(row);
      return;
    }

    for (const object of payload.objects) {
      const row = document.createElement("tr");

      const file = document.createElement("td");
      const wrap = document.createElement("div");
      wrap.className = "file-cell";
      wrap.append(fileIcon(object.key));
      const meta = document.createElement("div");
      meta.className = "file-meta";
      const name = document.createElement("span");
      name.className = "file-name";
      name.textContent = object.display_name || shortKey(object.key);
      name.title = object.display_name || object.key;
      const key = document.createElement("span");
      key.className = "file-key";
      key.textContent = object.key;
      meta.append(name, key);
      if (object.notes) {
        const note = document.createElement("span");
        note.className = "file-note";
        note.textContent = `📝 ${object.notes}`;
        note.title = object.notes;
        meta.append(note);
      }
      wrap.append(meta);
      file.append(wrap);

      const type = document.createElement("td");
      type.textContent = extOf(object.key).replace(".", "").toUpperCase() || "—";

      const size = document.createElement("td");
      size.className = "num";
      size.textContent = fmtBytes(object.size_bytes);

      const when = document.createElement("td");
      when.className = "muted";
      when.textContent = fmtDate(object.last_modified);

      const link = document.createElement("td");
      if (object.download_url) {
        const anchor = document.createElement("a");
        anchor.href = object.download_url;
        anchor.target = "_blank";
        anchor.rel = "noopener";
        anchor.textContent = "تنزيل";
        link.append(anchor);
      } else {
        link.className = "muted";
        link.textContent = "—";
      }

      row.append(file, type, size, when, link);
      body.append(row);
    }
  }

  /* ---------- cluster page ---------- */

  async function loadCluster() {
    const { ok, body } = await getJSON("/api/state");
    if (!ok || !body) return;
    const cluster = body.cluster || {};
    const local = cluster.local || {};

    renderStorage(body.storage);
    renderLeaderChip(cluster);

    const leader = $("c-leader");
    if (leader) leader.textContent = local.leader_id || "—";
    const term = $("c-term");
    if (term) term.textContent = local.term ?? "—";
    const state = $("c-state");
    if (state) state.textContent = local.election_state || "—";

    const split = $("c-split");
    if (split) split.hidden = !cluster.split_brain;

    const badge = $("nodes-badge");
    if (badge) {
      const reachable = (cluster.nodes || []).filter((node) => node.reachable).length;
      badge.textContent = `${reachable}/${(cluster.nodes || []).length} متصلة`;
      badge.className = `badge ${reachable === (cluster.nodes || []).length ? "is-ok" : "is-warn"}`;
    }

    renderNodeList($("cluster-nodes"), cluster.nodes || [], local.leader_id, {});

    const mode = $("c-mode");
    if (mode) mode.textContent = cluster.single_node ? "عقدة واحدة (بدون نظيرة)" : "مجموعة من عقدتين";
    const timeout = $("c-election-timeout");
    if (timeout) timeout.textContent = `${cluster.election_timeout_seconds ?? "—"}s`;

    renderLog($("frames-log"), cluster.messages || []);
    const frames = $("frames-badge");
    if (frames) frames.textContent = `${(cluster.messages || []).length} رسالة`;

    const footer = $("footer-status");
    if (footer) {
      footer.textContent = cluster.split_brain
        ? "انقسام قيادة — العقدتان تعلنان قائدين مختلفين"
        : `القائد ${local.leader_id || "غير معروف"} · دورة ${local.term ?? "—"}`;
    }
  }

  function initElectionForm() {
    const form = $("election-form");
    if (!form) return;
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = $("election-btn");
      if (button) button.disabled = true;
      try {
        const response = await fetch("/election/start", {
          method: "POST",
          headers: { Accept: "application/json" },
        });
        const body = await response.json();
        if (!response.ok || body.error) {
          const detail = body.detail || body.error || `HTTP ${response.status}`;
          toast("warn", "لم يبدأ الانتخاب", body.error === "no_peers" ? "هذه عقدة واحدة بلا نظيرة." : detail);
        } else {
          toast(
            "ok",
            "اكتمل الانتخاب",
            `القائد ${body.leader_id} في الدورة ${body.term} (${body.status}).`
          );
        }
        loadCluster();
      } catch (error) {
        toast("err", "فشل الطلب", error.message);
      } finally {
        if (button) button.disabled = false;
      }
    });
  }

  /* ---------- monitor page ---------- */

  const PROBES = [
    { path: "/healthz", label: "صحة التطبيق" },
    { path: "/readyz", label: "الجاهزية (S3)" },
    { path: "/leader", label: "القائد" },
    { path: "/api/objects", label: "قائمة المخزن" },
  ];

  async function runProbes() {
    const body = $("probe-body");
    if (!body) return;
    body.replaceChildren();

    for (const probe of PROBES) {
      const started = performance.now();
      let status = 0;
      let ok = false;
      try {
        const response = await fetch(probe.path, { headers: { Accept: "application/json" } });
        status = response.status;
        ok = response.ok;
      } catch (error) {
        ok = false;
      }
      const elapsed = Math.round(performance.now() - started);

      const row = document.createElement("tr");
      const name = document.createElement("td");
      name.innerHTML = `<span class="mono">${probe.path}</span><br><span class="muted">${probe.label}</span>`;
      const result = document.createElement("td");
      result.innerHTML = `<span class="badge ${ok ? "is-ok" : "is-bad"}">${ok ? "سليم" : "فشل"} ${status || ""}</span>`;
      const time = document.createElement("td");
      time.className = "num mono";
      time.textContent = `${elapsed} ms`;
      row.append(name, result, time);
      body.append(row);
    }
  }

  async function loadMonitor() {
    const { ok, body } = await getJSON("/api/monitor");
    if (!ok || !body) return;
    const cluster = body.cluster || {};
    const local = cluster.local || {};

    const app = $("m-app");
    if (app) app.innerHTML = '<span class="badge is-ok">قيد التشغيل</span>';
    const nodes = $("m-nodes");
    if (nodes) {
      const reachable = (cluster.nodes || []).filter((node) => node.reachable).length;
      nodes.textContent = `${fmtNum(reachable)} / ${fmtNum((cluster.nodes || []).length)}`;
    }
    const heartbeat = $("m-heartbeat");
    if (heartbeat) heartbeat.textContent = fmtAge(local.heartbeat_age_seconds);

    renderStorage(body.storage || { connected: false });
    renderLeaderChip(cluster);

    renderNodeList($("monitor-nodes"), cluster.nodes || [], local.leader_id, { showHeartbeat: true });
    renderLog($("events-log"), body.messages || []);
    const badge = $("events-badge");
    if (badge) badge.textContent = `${(body.messages || []).length} حدث`;

    const footer = $("footer-status");
    if (footer) footer.textContent = `آخر فحص ${new Date().toLocaleTimeString("ar", { hour12: false })}`;
  }

  /* ---------- settings page ---------- */

  function initSettingsCheck() {
    const button = $("run-check");
    if (!button) return;
    button.addEventListener("click", async () => {
      button.disabled = true;
      const body = $("check-body");
      body.replaceChildren();
      const checks = [
        { label: "صحة التطبيق", path: "/healthz" },
        { label: "جاهزية التخزين", path: "/readyz" },
        { label: "حالة المجموعة", path: "/cluster/status" },
        { label: "قائمة المخزن", path: "/api/objects" },
      ];
      for (const check of checks) {
        let ok = false;
        let detail = "";
        try {
          const response = await fetch(check.path, { headers: { Accept: "application/json" } });
          ok = response.ok;
          const payload = await response.json().catch(() => null);
          if (check.path === "/readyz" && payload && payload.storage) {
            detail = payload.status;
          } else if (check.path === "/api/objects" && payload) {
            detail = `${payload.count ?? 0} كائن`;
          } else if (payload && payload.leader_id) {
            detail = `القائد ${payload.leader_id}`;
          } else {
            detail = `HTTP ${response.status}`;
          }
        } catch (error) {
          detail = "تعذّر الاتصال";
        }
        const row = document.createElement("tr");
        row.innerHTML = `<td>${check.label}</td><td><span class="badge ${ok ? "is-ok" : "is-bad"}">${ok ? "سليم" : "فشل"}</span></td><td class="muted">${detail}</td>`;
        body.append(row);
      }
      button.disabled = false;
    });
  }

  /* ---------- boot ---------- */

  initSidebar();

  if (page === "dashboard") {
    loadDashboard();
    window.setInterval(() => {
      if (!document.hidden) loadDashboard();
    }, 4000);
  }

  if (page === "upload") {
    initUpload();
  }

  if (page === "files") {
    const refresh = $("refresh-files");
    if (refresh) {
      refresh.addEventListener("click", () => {
        loadFiles.force = true;
        loadFiles();
      });
    }
    loadFiles();
  }

  if (page === "cluster") {
    initElectionForm();
    loadCluster();
    window.setInterval(() => {
      if (!document.hidden) loadCluster();
    }, POLL_MS);
  }

  if (page === "monitor") {
    const probes = $("run-probes");
    if (probes) probes.addEventListener("click", runProbes);
    loadMonitor();
    runProbes();
    window.setInterval(() => {
      if (!document.hidden) loadMonitor();
    }, POLL_MS);
  }

  if (page === "settings") {
    initSettingsCheck();
    getJSON("/api/state").then(({ ok, body }) => {
      if (ok && body) renderStorage(body.storage);
    });
  }
})();