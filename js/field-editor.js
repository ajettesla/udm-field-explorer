/* field-editor.js -- graphical field editor with tree + form panes */
window.FieldEditor = (() => {
  const STATE_KEY = "udmfe.fieldEditor";

  let state = {
    mode: "event",
    searchQuery: "",
    expandedPaths: new Set(),
    selectedPath: null,
    showCommonOnly: false,
    isDirty: false,
    pendingChanges: new Map()
  };

  let treeSearchEl = null;
  let commonOnlyEl = null;
  let treeEl = null;
  let editorEl = null;

  const VALID_TYPES = ["string", "int32", "int64", "uint32", "uint64", "float", "double", "bool", "boolean", "bytes", "timestamp", "enum", "object"];
  const KINDS = ["", "hash", "ip", "email", "url", "port", "mac", "hostname", "geo", "identifier", "aws_arn", "gcp_resource", "azure_resource_id", "k8s_resource", "okta_user_id"];

  function init() {
    restoreState();
    applyDraft();
    bindEvents();
    renderTree();
    renderEditor();
    renderChangesPreview();
    updateSaveButtonState();
  }

  function setMode(mode) {
    state.mode = mode;
    state.selectedPath = null;
    state.searchQuery = "";
    state.expandedPaths.clear();
    if (treeSearchEl) treeSearchEl.value = "";
    if (commonOnlyEl) commonOnlyEl.checked = false;
    state.showCommonOnly = false;
    applyDraft();
    renderTree();
    renderEditor();
    renderChangesPreview();
    updateSaveButtonState();
  }

  function getPrefix() {
    return state.mode === "event" ? "event.idm.read_only_udm." : "event.idm.graph.";
  }

  function getCur() {
    return window.FieldEditorState ? window.FieldEditorState.data[state.mode] : null;
  }

  /* ===================== State Persistence ===================== */

  function persistState() {
    try {
      sessionStorage.setItem(STATE_KEY, JSON.stringify({
        expandedPaths: Array.from(state.expandedPaths),
        showCommonOnly: state.showCommonOnly,
        searchQuery: state.searchQuery
      }));
    } catch {}
  }

  function restoreState() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(STATE_KEY) || "{}");
      state.expandedPaths = new Set(saved.expandedPaths || []);
      state.showCommonOnly = saved.showCommonOnly || false;
      state.searchQuery = saved.searchQuery || "";
    } catch {}
  }

  /* ===================== Tree Rendering ===================== */

  function bindEvents() {
    treeSearchEl = $("tree-search");
    commonOnlyEl = $("common-only");
    treeEl = $("field-tree");
    editorEl = $("field-editor");

    if (treeSearchEl) {
      treeSearchEl.addEventListener("input", debounce(() => {
        state.searchQuery = treeSearchEl.value;
        persistState();
        renderTree();
      }, 150));
    }

    if (commonOnlyEl) {
      commonOnlyEl.addEventListener("change", () => {
        state.showCommonOnly = commonOnlyEl.checked;
        persistState();
        renderTree();
      });
    }

    if (treeEl) {
      treeEl.addEventListener("click", e => {
        const row = e.target.closest(".field-tree-row");
        if (!row) return;

        const caret = e.target.closest(".tree-caret");
        const path = row.parentElement.dataset.path;

        if (caret && row.parentElement.querySelector(".field-tree-list")) {
          toggleExpanded(path);
          return;
        }

        selectPath(path);
      });

      treeEl.addEventListener("keydown", e => {
        const selected = treeEl.querySelector(".field-tree-row.selected");
        if (!selected) return;

        const path = selected.parentElement.dataset.path;

        if (e.key === "ArrowDown") {
          e.preventDefault();
          const next = getNextVisibleRow(selected);
          if (next) selectPath(next.parentElement.dataset.path);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          const prev = getPrevVisibleRow(selected);
          if (prev) selectPath(prev.parentElement.dataset.path);
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          const path = selected.parentElement.dataset.path;
          if (hasChildren(path)) {
            state.expandedPaths.add(path);
            persistState();
            renderTree();
            selectPath(path);
          }
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          const path = selected.parentElement.dataset.path;
          if (state.expandedPaths.has(path)) {
            state.expandedPaths.delete(path);
            persistState();
            renderTree();
          } else {
            const parent = getParentPath(path);
            if (parent !== undefined) selectPath(parent);
          }
        } else if (e.key === "Enter") {
          focusEditor();
        }
      });
    }

    // Save / Commit buttons are re-rendered with the form — use delegation on the pane
    if (editorEl) {
      editorEl.addEventListener("click", e => {
        if (e.target.closest("#save-draft-btn")) {
          e.preventDefault();
          saveField();
        }
        if (e.target.closest("#commit-btn")) {
          e.preventDefault();
          commitChanges();
        }
      });
    }

    // Discard button in the pending-changes preview
    const changesEl = $("changes-preview");
    if (changesEl) {
      changesEl.addEventListener("click", e => {
        if (e.target.closest("#discard-changes-btn")) discardChanges();
      });
    }

    // Form inputs - mark dirty
    if (editorEl) {
      editorEl.addEventListener("input", e => {
        if (e.target.matches("input, select, textarea")) {
          state.isDirty = true;
          updateSaveButtonState();
          updateParserPathPreview();
        }
      });
    }
  }

  function debounce(fn, ms) {
    let timer;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), ms);
    };
  }

  /* ===================== Tree Data & Rendering ===================== */

  function getCurDataset() {
    const ds = window.FieldEditorState?.data?.[state.mode];
    return ds;
  }

  function getAllPaths() {
    const ds = getCurDataset();
    return ds?.fields?.map(f => f.path) || [];
  }

  function getChildren(parentPath) {
    const ds = getCurDataset();
    return ds?.children?.[parentPath] || [];
  }

  function hasChildren(path) {
    return getChildren(path).length > 0;
  }

  function getParentPath(path) {
    if (!path) return undefined;
    const parts = path.split(".");
    if (parts.length <= 1) return "";
    return parts.slice(0, -1).join(".");
  }

  function isCommon(path) {
    const ds = getCurDataset();
    return ds?.common?.includes(path) || false;
  }

  function filterField(f) {
    if (state.showCommonOnly && !isCommon(f.path)) return false;
    if (state.searchQuery) {
      const q = state.searchQuery.toLowerCase();
      if (!f.name.toLowerCase().includes(q) && !f.path.toLowerCase().includes(q)) return false;
    }
    return true;
  }

  function renderTree() {
    if (!treeEl) return;
    treeEl.innerHTML = "";
    treeEl.appendChild(buildTreeNode("", 0));
    if (state.selectedPath) {
      const row = treeEl.querySelector(`.field-tree-row[data-path="${escHtml(state.selectedPath)}"]`);
      if (row) {
        row.classList.add("selected");
        row.scrollIntoView({ block: "nearest" });
      }
    }
  }

  function buildTreeNode(parentPath, depth) {
    const ul = document.createElement("ul");
    ul.className = "field-tree-list";
    ul.style.paddingLeft = depth === 0 ? "0" : "16px";

    const children = getChildren(parentPath)
      .filter(filterField)
      .sort((a, b) => a.name.localeCompare(b.name));

    children.forEach(f => {
      const isExpanded = state.expandedPaths.has(f.path);
      const hasKids = hasChildren(f.path);

      const li = document.createElement("li");
      li.className = "field-tree-item";
      li.dataset.path = f.path;

      const row = document.createElement("div");
      row.className = "field-tree-row" +
        (state.selectedPath === f.path ? " selected" : "") +
        (hasKids ? " has-children" : "");
      row.dataset.path = f.path;

      const kindBadge = f.kind ? `<span class="kind-badge">${escHtml(f.kind)}</span>` : "";
      const commonBadge = isCommon(f.path) ? '<span class="common-badge" title="Common field">*</span>' : "";
      const caret = hasKids ? `<span class="tree-caret" aria-expanded="${isExpanded}">${isExpanded ? "v" : ">"}</span>` : '<span class="tree-caret empty"></span>';
      const typeTag = `<span class="tree-type ${typeClass(f.type)}">${escHtml(treeTag(f))}</span>`;

      row.innerHTML = `${caret}<span class="tree-name">${escHtml(f.name)}</span>${typeTag}${kindBadge}${commonBadge}`;
      li.appendChild(row);

      // Drag and drop for reordering
      row.draggable = true;
      row.addEventListener("dragstart", e => {
        e.dataTransfer.setData("text/plain", f.path);
        e.dataTransfer.effectAllowed = "move";
        row.classList.add("dragging");
        e.dataTransfer.setDragImage(row, 0, 0);
      });
      row.addEventListener("dragend", e => {
        row.classList.remove("dragging");
      });
      row.addEventListener("dragover", e => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        row.classList.add("drag-over");
      });
      row.addEventListener("dragleave", e => {
        row.classList.remove("drag-over");
      });
      row.addEventListener("drop", e => {
        e.preventDefault();
        e.stopPropagation();
        row.classList.remove("drag-over");
        const targetPath = f.path;
        const sourcePath = e.dataTransfer.getData("text/plain");
        if (sourcePath && sourcePath !== targetPath) {
          moveField(sourcePath, targetPath);
        }
      });

      // Right-click context menu
      row.addEventListener("contextmenu", e => {
        e.preventDefault();
        e.stopPropagation();
        showContextMenu(e.clientX, e.clientY, f.path);
      });

      // Double-click to rename
      row.addEventListener("dblclick", e => {
        e.preventDefault();
        e.stopPropagation();
        startInlineRename(f.path, row);
      });

      if (hasKids) {
        const childUl = buildTreeNode(f.path, depth + 1);
        childUl.hidden = !isExpanded;
        li.appendChild(childUl);
      }

      ul.appendChild(li);
    });

    return ul;
  }

  function toggleExpanded(path) {
    if (state.expandedPaths.has(path)) {
      state.expandedPaths.delete(path);
    } else {
      state.expandedPaths.add(path);
    }
    persistState();
    renderTree();
    selectPath(path);
  }

  function selectPath(path) {
    state.selectedPath = path;
    renderTree();
    renderEditor();
  }

  function getNextVisibleRow(currentRow) {
    const allRows = Array.from(treeEl.querySelectorAll(".field-tree-row:not(.hidden)"));
    const idx = allRows.indexOf(currentRow);
    return allRows[idx + 1] || null;
  }

  function getPrevVisibleRow(currentRow) {
    const allRows = Array.from(treeEl.querySelectorAll(".field-tree-row:not(.hidden)"));
    const idx = allRows.indexOf(currentRow);
    return allRows[idx - 1] || null;
  }

  function focusEditor() {
    const firstInput = editorEl?.querySelector("input, select, textarea");
    if (firstInput) firstInput.focus();
  }

  /* ===================== Tree Context Menu & Inline Rename ===================== */

  let contextMenuEl = null;

  function showContextMenu(x, y, path) {
    // Remove existing context menu
    if (contextMenuEl) contextMenuEl.remove();

    const ds = getCurDataset();
    const field = ds?.byPath?.[path];
    if (!field) return;

    const hasChildren = hasChildren(path);
    const isExpanded = state.expandedPaths.has(path);

    contextMenuEl = document.createElement("div");
    contextMenuEl.className = "field-context-menu";
    contextMenuEl.style.cssText = `
      position: fixed; top: ${y}px; left: ${x}px; z-index: 10000;
      background: var(--bg-elev); border: 1px solid var(--border);
      border-radius: 8px; padding: 8px 0; min-width: 200px;
      box-shadow: var(--shadow); animation: fadeIn 0.1s ease;
    `;

    const items = [
      { label: "[+] Add child field", action: () => addChildField(path) },
      { label: "?? Rename", action: () => startInlineRename(path) },
      { label: isExpanded ? "[FOLDER] Collapse" : "? Expand", action: () => toggleExpanded(path) },
      { label: "[COPY] Duplicate", action: () => duplicateField(path) },
      { label: "[COPY] Copy path", action: () => copyPathToClipboard(path) },
      { type: "separator" },
      { label: "[DELETE] Delete", action: () => deleteFieldByPath(path), danger: true },
    ];

    contextMenuEl.innerHTML = items.map(item => {
      if (item.type === "separator") return '<div class="context-menu-separator" style="height:1px;background:var(--border);margin:4px 0;"></div>';
      return `<div class="context-menu-item${item.danger ? " danger" : ""}" style="padding:10px 16px;cursor:pointer;${item.danger ? "color:var(--danger);" : ""}">${item.label}</div>`;
    }).join("");

    contextMenuEl.querySelectorAll(".context-menu-item").forEach((el, i) => {
      const item = items[i];
      if (item.type === "separator") return;
      el.addEventListener("click", () => {
        contextMenuEl.remove();
        contextMenuEl = null;
        item.action();
      });
    });

    document.body.appendChild(contextMenuEl);

    // Close on outside click
    const closeMenu = e => {
      if (contextMenuEl && !contextMenuEl.contains(e.target)) {
        contextMenuEl.remove();
        contextMenuEl = null;
        document.removeEventListener("click", closeMenu);
      }
    };
    setTimeout(() => document.addEventListener("click", closeMenu), 0);
  }

  function addChildField(parentPath) {
    const ds = getCurDataset();
    if (!ds) return;

    let name = "new_field";
    let counter = 1;
    while (ds.byPath[`${parentPath}.${name}`] || ds.byPath[name]) name = "new_field_" + counter++;

    const newField = {
      name, path: `${parentPath}.${name}`, type: "string", repeated: false,
      kind: "", category: "", description: "",
      examples: [], aliases: [], parentPath, hasChildren: false
    };
    ds.fields.push(newField);
    rebuildDataset(ds);
    markChanged(newField.path, "added");
    renderTree();
    selectPath(newField.path);
    Toast.info("Child field created -- fill in details and save");
    saveDraft();
  }

  function deleteFieldByPath(path) {
    // Temporarily select the path to use existing delete logic
    const prevSelected = state.selectedPath;
    state.selectedPath = path;
    deleteField();
    state.selectedPath = prevSelected;
  }

  function copyPathToClipboard(path) {
    navigator.clipboard.writeText(path).then(() => {
      Toast.ok(`Copied: ${path}`);
    }).catch(() => Toast.err("Failed to copy path"));
  }

  let renameInput = null;

  function startInlineRename(path, row) {
    if (renameInput) return;

    const ds = getCurDataset();
    const field = ds?.byPath?.[path];
    if (!field) return;

    const nameSpan = row.querySelector(".tree-name");
    if (!nameSpan) return;

    const currentName = field.name;
    nameSpan.style.display = "none";

    renameInput = document.createElement("input");
    renameInput.type = "text";
    renameInput.value = currentName;
    renameInput.style.cssText = `
      padding: 2px 6px; border: 1px solid var(--accent); border-radius: 3px;
      font: inherit; font-size: .9rem; width: 100%; box-sizing: border-box;
    `;
    nameSpan.parentNode.insertBefore(renameInput, nameSpan.nextSibling);
    renameInput.focus();
    renameInput.select();

    const finishRename = () => {
      if (!renameInput) return;
      const newName = renameInput.value.trim();
      renameInput.remove();
      renameInput = null;
      nameSpan.style.display = "";

      if (newName && newName !== currentName) {
        const ds = getCurDataset();
        if (ds.byPath[path]) {
          // Rename the field
          const parentPath = getParentPath(path);
          const newPath = parentPath ? `${parentPath}.${newName}` : newName;
          if (ds.byPath[newPath] && newPath !== path) {
            Toast.err("Field already exists at this path");
            nameSpan.textContent = currentName;
            return;
          }
          // Update field name and path
          const field = ds.byPath[path];
          const oldPath = path;
          field.name = newName;
          field.path = newPath;
          // Update children paths
          updateChildrenPaths(ds, oldPath, newPath);
          rebuildDataset(ds);
          markChanged(newPath, "moved", oldPath);
          renderTree();
          selectPath(newPath);
          Toast.ok(`Field renamed to ${newName}`);
          saveDraft();
        } else {
          nameSpan.textContent = currentName;
        }
      } else {
        nameSpan.textContent = currentName;
      }
    };

    renameInput.addEventListener("blur", finishRename);
    renameInput.addEventListener("keydown", e => {
      if (e.key === "Enter") finishRename();
      if (e.key === "Escape") {
        renameInput.remove();
        renameInput = null;
        nameSpan.style.display = "";
      }
    });
  }

  function updateChildrenPaths(ds, oldPath, newPath) {
    const prefix = oldPath + ".";
    ds.fields.forEach(f => {
      if (f.path.startsWith(prefix)) {
        f.path = newPath + f.path.slice(oldPath.length);
        if (f.parentPath.startsWith(prefix)) {
          f.parentPath = newPath + f.parentPath.slice(oldPath.length);
        }
      }
    });
  }

  function moveField(sourcePath, targetPath) {
    const ds = getCurDataset();
    if (!ds) return;

    const sourceField = ds.byPath[sourcePath];
    const targetField = ds.byPath[targetPath];
    if (!sourceField || !targetField) return;

    // Don't allow moving a parent into its own child
    if (targetPath.startsWith(sourcePath + ".")) {
      Toast.err("Cannot move a parent into its own child");
      return;
    }

    // Determine new parent path
    const targetHasChildren = hasChildren(targetPath);
    const newParentPath = targetHasChildren ? targetPath : getParentPath(targetPath);
    
    // Calculate new path for source field
    const oldPath = sourcePath;
    const sourceName = sourceField.name;
    const newPath = newParentPath ? `${newParentPath}.${sourceField.name}` : sourceField.name;

    // Check if new path already exists (and isn't the same field)
    if (ds.byPath[newPath] && newPath !== sourcePath) {
      Toast.err("Field already exists at target location");
      return;
    }

    // Update field
    sourceField.parentPath = newParentPath || "";
    sourceField.path = newPath;

    // Update children paths
    updateChildrenPaths(ds, oldPath, newPath);
    rebuildDataset(ds);
    markChanged(newPath, "moved", oldPath);
    renderTree();
    selectPath(newPath);
    Toast.ok(`Moved ${sourceField.name} under ${targetField.name}`);
    saveDraft();
  }

  // Field templates configuration
  const FIELD_TEMPLATES = {
    "network.http": {
      type: "string",
      kind: "url",
      category: "Network",
      description: "HTTP request/response details",
      examples: ["GET /api/users HTTP/1.1", "POST /login HTTP/2"],
      aliases: ["http.request", "http.response"]
    },
    "network.dns": {
      type: "string",
      kind: "dns",
      category: "Network",
      description: "DNS query/response details",
      examples: ["A example.com", "AAAA example.com"],
      aliases: ["dns.query", "dns.response"]
    },
    "user.login": {
      type: "string",
      kind: "username",
      category: "Identity",
      description: "User login event",
      examples: ["john.doe", "jane.smith@company.com"],
      aliases: ["auth.login", "user.auth"]
    },
    "user.logout": {
      type: "string",
      kind: "username",
      category: "Identity",
      description: "User logout event",
      examples: ["john.doe", "session.end"],
      aliases: ["auth.logout", "session.end"]
    },
    "process.launch": {
      type: "string",
      kind: "path",
      category: "Process",
      description: "Process launch event",
      examples: ["C:\\Windows\\System32\\cmd.exe", "/bin/bash"],
      aliases: ["proc.launch", "process.start"]
    },
    "file.create": {
      type: "string",
      kind: "path",
      category: "File",
      description: "File creation event",
      examples: ["C:\\Users\\user\\document.pdf", "/home/user/file.txt"],
      aliases: ["file.create", "fs.create"]
    },
    "file.delete": {
      type: "string",
      kind: "path",
      category: "File",
      description: "File deletion event",
      examples: ["C:\\Temp\\malware.exe", "/tmp/suspicious.sh"],
      aliases: ["file.delete", "fs.delete"]
    },
    "file.modify": {
      type: "string",
      kind: "path",
      category: "File",
      description: "File modification event",
      examples: ["C:\\Windows\\System32\\drivers\\etc\\hosts", "/etc/passwd"],
      aliases: ["file.modify", "fs.modify"]
    },
    "registry.set": {
      type: "string",
      kind: "registry",
      category: "Registry",
      description: "Registry key/value set",
      examples: ["HKLM\\Software\\Microsoft\\Windows\\Run\\malware", "HKCU\\Software\\Run"],
      aliases: ["reg.set", "registry.set"]
    },
    "registry.delete": {
      type: "string",
      kind: "registry",
      category: "Registry",
      description: "Registry key/value deleted",
      examples: ["HKLM\\Software\\BadApp", "HKCU\\Software\\Malware"],
      aliases: ["reg.delete", "registry.delete"]
    },
    "scheduled.task": {
      type: "string",
      kind: "identifier",
      category: "Scheduled Task",
      description: "Scheduled task creation/modification",
      examples: ["\\Microsoft\\Windows\\Defrag", "CustomTask"],
      aliases: ["task.create", "task.modify"]
    },
    "service.install": {
      type: "string",
      kind: "identifier",
      category: "Service",
      description: "Service installation",
      examples: ["MalwareService", "Windows Update Service"],
      aliases: ["service.install", "svc.create"]
    },
    "dll.load": {
      type: "string",
      kind: "path",
      category: "Module",
      description: "DLL/Module load event",
      examples: ["C:\\Windows\\System32\\kernel32.dll", "/lib/x86_64-linux-gnu/libc.so.6"],
      aliases: ["module.load", "dll.load"]
    },
    "registry.disable": {
      type: "string",
      kind: "registry",
      category: "Registry",
      description: "Security feature disabled via registry",
      examples: ["HKLM\\Software\\Policies\\Microsoft\\Windows Defender\\DisableAntiSpyware=1"],
      aliases: ["security.disable", "defender.disable"]
    }
  };

  function applyFieldTemplate() {
    const select = document.getElementById("f-template");
    if (!select) return;
    
    const templateKey = select.value;
    if (!templateKey || !FIELD_TEMPLATES[templateKey]) return;

    const template = FIELD_TEMPLATES[templateKey];
    
    // Fill form fields
    document.getElementById("f-type").value = template.type || "";
    document.getElementById("f-kind").value = template.kind || "";
    document.getElementById("f-category").value = template.category || "";
    document.getElementById("f-desc").value = template.description || "";
    
    // Fill examples
    const examplesContainer = document.getElementById("examples-container");
    if (examplesContainer && template.examples) {
      const examplesHtml = template.examples.map((e, i) => `
        <div class="list-input-row">
          <input type="text" value="${escHtml(e)}" data-example-idx="${i}" placeholder="Example value ${i + 1}" />
          <button type="button" class="btn danger btn-sm" data-del-example="${i}">?</button>
        </div>
      `).join("") + `
        <div class="list-input-row">
          <input type="text" data-example-idx="new" placeholder="Add another example..." />
          <button type="button" class="btn secondary btn-sm" id="add-example">+</button>
        </div>
      `;
      examplesContainer.innerHTML = examplesHtml;
    }
    
    // Fill aliases
    const aliasesContainer = document.getElementById("aliases-container");
    if (aliasesContainer && template.aliases) {
      const aliasesHtml = template.aliases.map((a, i) => `
        <div class="list-input-row">
          <input type="text" value="${escHtml(a)}" data-alias-idx="${i}" placeholder="Alias ${i + 1}" />
          <button type="button" class="btn danger btn-sm" data-del-alias="${i}">?</button>
        </div>
      `).join("") + `
        <div class="list-input-row">
          <input type="text" data-alias-idx="new" placeholder="Add another alias..." />
          <button type="button" class="btn secondary btn-sm" id="add-alias">+</button>
        </div>
      `;
      aliasesContainer.innerHTML = aliasesHtml;
    }
    
    // Update kind select if it exists
    const kindSelect = document.getElementById("f-kind");
    if (kindSelect) {
      kindSelect.value = template.kind || "";
    }
    
    // Update type select
    const typeSelect = document.getElementById("f-type");
    if (typeSelect) {
      typeSelect.value = template.type || "";
    }
    
    // Update parser path preview
    updateParserPathPreview();
    
    // Mark as dirty
    state.isDirty = true;
    updateSaveButtonState();
    
    // Reset template selector
    document.getElementById("f-template").value = "";
    
    Toast.ok("Template applied -- review and save");
  }

  /* ===================== Editor Rendering ===================== */

  function renderEditor() {
    if (!editorEl) return;

    if (!state.selectedPath) {
      editorEl.innerHTML = `
        <div class="editor-empty">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
            <path d="M20 13c0 5-3.5 7.5-7.66 8.95A12.062 12.062 0 0 1 12 21.5c-2.6 0-5-.86-6.84-2.05C3.5 20.5 0 18 0 13a10 10 0 0 1 20 0z"></path>
            <line x1="12" y1="9" x2="12" y2="13"></line>
            <line x1="12" y1="17" x2="12.01" y2="17"></line>
          </svg>
          <p>Select a field from the tree to edit, or click "New Field" to create one.</p>
        </div>
      `;
      const pe = $("parser-path-value");
      if (pe) pe.textContent = "";
      return;
    }

    const ds = getCurDataset();
    const field = ds?.byPath?.[state.selectedPath];
    if (!field) return;

    const isNew = false;
    const parentOptions = buildParentOptions();
    const typeOpts = VALID_TYPES.map(t => `<option value="${t}" ${field.type === t ? "selected" : ""}>${t}</option>`).join("");
    const kindOpts = KINDS.map(k => `<option value="${k}" ${field.kind === k ? "selected" : ""}>${k || "(none)"}</option>`).join("");

    const examplesHtml = field.examples.map((e, i) => `
      <div class="list-input-row">
        <input type="text" value="${escHtml(e)}" data-example-idx="${i}" placeholder="Example value ${i + 1}" />
        <button type="button" class="btn danger btn-sm" data-del-example="${i}">?</button>
      </div>
    `).join("") + `
      <div class="list-input-row">
        <input type="text" data-example-idx="new" placeholder="Add another example..." />
        <button type="button" class="btn secondary btn-sm" id="add-example">+</button>
      </div>
    `;

    const aliasesHtml = field.aliases.map((a, i) => `
      <div class="list-input-row">
        <input type="text" value="${escHtml(a)}" data-alias-idx="${i}" placeholder="Alias ${i + 1}" />
        <button type="button" class="btn danger btn-sm" data-del-alias="${i}">?</button>
      </div>
    `).join("") + `
      <div class="list-input-row">
        <input type="text" data-alias-idx="new" placeholder="Add another alias..." />
        <button type="button" class="btn secondary btn-sm" id="add-alias">+</button>
      </div>
    `;

    const parserPath = getPrefix() + field.path;

    editorEl.innerHTML = `
      <div class="editor-header">
        <h2 class="editor-title">Edit: ${escHtml(field.name)}</h2>
        <div class="editor-actions">
          <button class="btn secondary" id="duplicate-field" title="Duplicate field">[COPY] Duplicate</button>
          <button class="btn danger" id="delete-field" title="Delete field">[DELETE] Delete</button>
        </div>
      </div>
      <form id="field-form">
        <input type="hidden" id="f-path" value="${escHtml(field.path)}" />
        <input type="hidden" id="f-is-new" value="false" />

        <div class="field-row single">
          <div class="field-group">
            <label>Field Name</label>
            <input id="f-name" type="text" value="${escHtml(field.name)}" required />
            <span class="field-hint">Path: ${escHtml(field.path)}</span>
          </div>
        </div>

        <div class="field-row">
          <div class="field-group">
            <label>Parent Path</label>
            <select id="f-parent">${buildParentOptions(field.parentPath)}</select>
          </div>
          <div class="field-group">
            <label>Type</label>
            <select id="f-type">${typeOpts}</select>
          </div>
        </div>

        <div class="field-row">
          <div class="field-group">
            <label>Repeated (array)</label>
            <div style="display:flex;gap:16px;align-items:center;">
              <label style="cursor:pointer;"><input type="radio" name="f-repeated" value="false" ${!field.repeated ? "checked" : ""}> No</label>
              <label style="cursor:pointer;"><input type="radio" name="f-repeated" value="true" ${field.repeated ? "checked" : ""}> Yes</label>
            </div>
          </div>
          <div class="field-group">
            <label>Kind (semantic tag)</label>
            <select id="f-kind">${kindOpts}</select>
          </div>
        </div>


        <div class="field-row single">
          <div class="field-group">
            <label>Field Template</label>
            <select id="f-template">
              <option value="">-- Select a template --</option>
              <option value="network.http">Network HTTP Request</option>
              <option value="network.dns">Network DNS Query</option>
              <option value="user.login">User Login</option>
              <option value="user.logout">User Logout</option>
              <option value="process.launch">Process Launch</option>
              <option value="file.create">File Creation</option>
              <option value="file.delete">File Deletion</option>
              <option value="file.modify">File Modification</option>
              <option value="registry.set">Registry Set</option>
              <option value="registry.delete">Registry Delete</option>
              <option value="scheduled.task">Scheduled Task</option>
              <option value="service.install">Service Installation</option>
              <option value="dll.load">DLL Load</option>
              <option value="registry.disable">Registry Disable</option>
            </select>
          </div>
        </div>

        <div class="field-row single">
          <div class="field-group">
            <label>Category</label>
            <input id="f-category" type="text" value="${escHtml(field.category || "")}" placeholder="e.g. Network, Identity, Cloud" />
          </div>
        </div>

        <div class="field-row single">
          <div class="field-group">
            <label>Description</label>
            <textarea id="f-desc" rows="3">${escHtml(field.description || "")}</textarea>
          </div>
        </div>

        <div class="field-row single">
          <div class="field-group">
            <label>Examples</label>
            <div id="examples-container" class="list-inputs">${examplesHtml}</div>
          </div>
        </div>

        <div class="field-row single">
          <div class="field-group">
            <label>Aliases (extra search terms)</label>
            <div id="aliases-container" class="list-inputs">${aliasesHtml}</div>
          </div>
        </div>

        <div class="parser-path-preview">
          <div class="parser-path-label">Parser Path</div>
          <div class="parser-path-value" id="parser-path-value">
            <span class="parser-prefix">${escHtml(getPrefix())}</span>
            <span class="parser-field">${escHtml(field.path)}</span>
          </div>
        </div>

        <div class="btn-row">
          <button type="button" class="btn secondary" id="cancel-edit">Cancel</button>
          <button type="button" class="btn secondary" id="save-draft-btn">Save</button>
          <button type="button" class="btn primary" id="commit-btn">Commit to GitHub</button>
        </div>
      </form>
    `;

    bindEditorEvents();
    updateParserPathPreview();
    updateSaveButtonState();
  }

  function buildParentOptions(selected = "") {
    const ds = getCurDataset();
    if (!ds) return '<option value="">(root)</option>';
    const options = ['<option value="">(root)</option>'];
    ds.fields.forEach(f => {
      options.push(`<option value="${escHtml(f.path)}" ${f.path === selected ? "selected" : ""}>${escHtml(f.path)}</option>`);
    });
    return options.join("");
  }

  function bindEditorEvents() {
    // Dynamic buttons
    const delExBtn = editorEl?.querySelector("#del-example");
    const delAlBtn = editorEl?.querySelector("#del-alias");
    // Use event delegation for dynamic rows
    const examplesContainer = editorEl?.querySelector("#examples-container");
    const aliasesContainer = editorEl?.querySelector("#aliases-container");

    if (examplesContainer) {
      examplesContainer.addEventListener("click", e => {
        if (e.target.id === "add-example") {
          const idx = examplesContainer.querySelectorAll("[data-example-idx]").length;
          const div = document.createElement("div");
          div.className = "list-input-row";
          div.innerHTML = `<input type="text" data-example-idx="${idx}" placeholder="Example value ${idx + 1}" /><button type="button" class="btn danger btn-sm" data-del-example="${idx}">?</button>`;
          examplesContainer.appendChild(div);
        } else if (e.target.dataset.delExample !== undefined) {
          e.target.closest(".list-input-row").remove();
        }
      });
    }

    if (aliasesContainer) {
      aliasesContainer.addEventListener("click", e => {
        if (e.target.id === "add-alias") {
          const idx = aliasesContainer.querySelectorAll("[data-alias-idx]").length;
          const div = document.createElement("div");
          div.className = "list-input-row";
          div.innerHTML = `<input type="text" data-alias-idx="${idx}" placeholder="Alias ${idx + 1}" /><button type="button" class="btn danger btn-sm" data-del-alias="${idx}">?</button>`;
          aliasesContainer.appendChild(div);
        } else if (e.target.dataset.delAlias !== undefined) {
          e.target.closest(".list-input-row").remove();
        }
      });
    }

    // Form submit
    const form = editorEl?.querySelector("#field-form");
    if (form) {
      form.addEventListener("submit", e => {
        e.preventDefault();
        saveField();
      });
    }

    // Cancel
    const cancelBtn = editorEl?.querySelector("#cancel-edit");
    if (cancelBtn) {
      cancelBtn.addEventListener("click", () => {
        state.selectedPath = null;
        renderTree();
        renderEditor();
      });
    }

    // Duplicate
    const dupBtn = editorEl?.querySelector("#duplicate-field");
    if (dupBtn) {
      dupBtn.addEventListener("click", duplicateField);
    }

    // Delete
    const delBtn = editorEl?.querySelector("#delete-field");
    if (delBtn) {
      delBtn.addEventListener("click", deleteField);
    }

  // Input changes for parser path preview
  const inputs = editorEl?.querySelectorAll("#f-name, #f-parent");
  inputs?.forEach(input => input.addEventListener("input", updateParserPathPreview));

  // Field template dropdown
  const templateSelect = editorEl?.querySelector("#f-template");
  if (templateSelect) {
    templateSelect.addEventListener("change", applyFieldTemplate);
  }
  }

  function updateParserPathPreview() {
    const parserPathEl = $("parser-path-value");
    if (!parserPathEl) return;
    const name = $("f-name")?.value || "";
    const parent = $("f-parent")?.value || "";
    const path = parent ? parent + "." + name : name;
    const prefix = getPrefix();
    parserPathEl.innerHTML = `<span class="parser-prefix">${escHtml(prefix)}</span><span class="parser-field">${escHtml(path)}</span>`;
  }

  function updateSaveButtonState() {
    const saveBtn = $("save-draft-btn");
    if (saveBtn) {
      saveBtn.disabled = !state.selectedPath;
      saveBtn.textContent = "Save";
    }
    const commitBtn = $("commit-btn");
    if (commitBtn) {
      const n = state.pendingChanges.size;
      commitBtn.disabled = n === 0;
      commitBtn.textContent = n > 0 ? `Commit to GitHub (${n})` : "Commit to GitHub";
    }
  }

  /* ===================== Change Tracking & Drafts ===================== */

  const DRAFT_PREFIX = "udmfe.draft.";

  function markChanged(path, type, oldPath) {
    state.pendingChanges.set(path, { type, oldPath: oldPath || null });
    state.isDirty = true;
    renderChangesPreview();
    updateSaveButtonState();
    window.updateDatasetCounts?.();
  }

  function saveDraft() {
    const ds = getCurDataset();
    if (!ds) return;
    try {
      const changes = Array.from(state.pendingChanges.entries());
      localStorage.setItem(DRAFT_PREFIX + state.mode, JSON.stringify({ fields: ds.fields, changes }));
      Toast.ok("Changes saved locally — click Commit to push to GitHub");
    } catch (e) {
      Toast.err("Local save failed: " + e.message);
    }
  }

  function applyDraft() {
    try {
      const raw = localStorage.getItem(DRAFT_PREFIX + state.mode);
      if (!raw) return;
      const ds = getCurDataset();
      if (!ds) return;
      const draft = JSON.parse(raw);
      if (Array.isArray(draft.fields) && draft.fields.length) {
        ds.fields = draft.fields;
        rebuildDataset(ds);
      }
      if (Array.isArray(draft.changes)) {
        state.pendingChanges = new Map(draft.changes);
      }
      state.isDirty = state.pendingChanges.size > 0;
      renderChangesPreview();
      updateSaveButtonState();
    } catch (e) {
      console.warn("Failed to apply local draft:", e.message);
    }
  }

  function clearPendingChanges() {
    state.pendingChanges.clear();
    state.isDirty = false;
    try { localStorage.removeItem(DRAFT_PREFIX + state.mode); } catch {}
    renderChangesPreview();
    updateSaveButtonState();
    window.updateDatasetCounts?.();
  }

  /* Render pending changes as an indented tree inside #changes-preview */
  function renderChangesPreview() {
    const el = $("changes-preview");
    if (!el) return;
    const changes = state.pendingChanges;
    if (!changes.size) {
      el.hidden = true;
      el.innerHTML = "";
      return;
    }

    const badges = {
      added: '<span class="change-badge change-added" title="Added">+</span>',
      modified: '<span class="change-badge change-modified" title="Modified">~</span>',
      deleted: '<span class="change-badge change-deleted" title="Deleted">-</span>',
      moved: '<span class="change-badge change-moved" title="Renamed/moved">&rarr;</span>'
    };

    // Build a nested tree from the dotted paths
    const root = { name: "", children: new Map(), change: null };
    changes.forEach((info, path) => {
      const parts = path.split(".");
      let node = root;
      parts.forEach((p, i) => {
        if (!node.children.has(p)) node.children.set(p, { name: p, children: new Map(), change: null });
        node = node.children.get(p);
        if (i === parts.length - 1) node.change = info;
      });
    });

    const rows = [];
    function walk(node, depth) {
      for (const child of node.children.values()) {
        const pad = 8 + depth * 14;
        let label = `<span class="change-path" style="padding-left:${pad}px">${escHtml(child.name)}</span>`;
        if (child.change) {
          label += " " + (badges[child.change.type] || "");
          if (child.change.type === "moved" && child.change.oldPath) {
            label += ` <span class="change-oldpath" title="Old path">${escHtml(child.change.oldPath)}</span>`;
          }
        }
        rows.push(`<div class="change-row">${label}</div>`);
        walk(child, depth + 1);
      }
    }
    walk(root, 0);

    el.hidden = false;
    el.innerHTML = `
      <div class="changes-header">
        <span>Pending Changes (${changes.size})</span>
        <button type="button" class="tool-btn changes-discard" id="discard-changes-btn" title="Discard all pending changes and restore the last committed schema">Discard All</button>
      </div>
      <div class="changes-list">${rows.join("")}</div>
    `;
  }

  function discardChanges() {
    const ds = getCurDataset();
    if (!ds) return;
    if (!confirm("Discard all pending changes? The schema will be restored to the last committed version.")) return;

    try {
      if (ds.pristine) {
        ds.fields = JSON.parse(ds.pristine);
      }
    } catch {
      Toast.err("Could not restore committed schema");
      return;
    }
    rebuildDataset(ds);
    state.selectedPath = null;
    clearPendingChanges();
    renderTree();
    renderEditor();
    Toast.ok("All pending changes discarded");
  }

  /* ===================== Save / Delete / Duplicate ===================== */

  async function saveField() {
    const btn = $("save-draft-btn");
    if (!btn) return;

    const name = $("f-name")?.value?.trim();
    const parent = $("f-parent")?.value || "";
    const type = $("f-type")?.value;
    const repeated = editorEl?.querySelector('input[name="f-repeated"]:checked')?.value === "true";
    const kind = $("f-kind")?.value || "";
    const category = $("f-category")?.value?.trim() || "";
    const description = $("f-desc")?.value?.trim() || "";
    const examples = Array.from(editorEl?.querySelectorAll("#examples-container input[data-example-idx]") || [])
      .map(el => el.value.trim()).filter(Boolean);
    const aliases = Array.from(editorEl?.querySelectorAll("#aliases-container input[data-alias-idx]") || [])
      .map(el => el.value.trim()).filter(Boolean);

    if (!name) { Toast.err("Field name is required."); return; }

    const ds = getCurDataset();
    const path = parent ? parent + "." + name : name;

    if (ds.byPath[path] && path !== state.selectedPath) {
      Toast.err("Field already exists at this path.");
      return;
    }

    const isNew = state.selectedPath !== (parent ? parent + "." + name : name);

    // Update local state
    const newField = {
      name, path, type, repeated, kind, category, description,
      examples, aliases, parentPath: parent, hasChildren: false
    };

    if (isNew) {
      ds.fields.push(newField);
    } else {
      const idx = ds.fields.findIndex(f => f.path === state.selectedPath);
      if (idx >= 0) ds.fields[idx] = { ...ds.fields[idx], ...newField, path };
    }

    rebuildDataset(ds);
    markChanged(newField.path, isNew ? "added" : "modified");
    renderTree();
    selectPath(newField.path);
    Toast.ok(isNew ? "Field created locally — click Save, then Commit to push" : "Field updated locally — click Save, then Commit to push");
    saveDraft();
  }

  async function duplicateField() {
    if (!state.selectedPath) return;
    const ds = getCurDataset();
    const field = ds.byPath[state.selectedPath];
    if (!field) return;

    let newName = field.name + "_copy";
    let newPath = field.parentPath ? field.parentPath + "." + newName : newName;
    let counter = 1;
    while (ds.byPath[newPath]) {
      newName = field.name + "_copy" + counter++;
      newPath = field.parentPath ? field.parentPath + "." + newName : newName;
    }

    const newField = { ...field, name: newName, path: newPath, hasChildren: false };
    ds.fields.push(newField);
    rebuildDataset(ds);
    markChanged(newPath, "added");
    renderTree();
    selectPath(newPath);
    Toast.ok("Field duplicated locally");
    saveDraft();
  }

  async function duplicateFieldByPath(path) {
    const ds = getCurDataset();
    const field = ds.byPath[path];
    if (!field) return;

    let newName = field.name + "_copy";
    let newPath = field.parentPath ? field.parentPath + "." + newName : newName;
    let counter = 1;
    while (ds.byPath[newPath]) {
      newName = field.name + "_copy" + counter++;
      newPath = field.parentPath ? field.parentPath + "." + newName : newName;
    }

    const newField = { ...field, name: newName, path: newPath, hasChildren: false };
    ds.fields.push(newField);
    rebuildDataset(ds);
    markChanged(newPath, "added");
    renderTree();
    selectPath(newPath);
    Toast.ok("Field duplicated locally");
    saveDraft();
  }

  async function deleteField() {
    if (!state.selectedPath) return;
    if (!confirm("Delete this field and all its children?")) return;

    const ds = getCurDataset();
    const field = ds.byPath[state.selectedPath];
    if (!field) return;

    // Collect all descendant paths
    const toDelete = [state.selectedPath];
    function collectChildren(path) {
      getChildren(path).forEach(f => {
        toDelete.push(f.path);
        collectChildren(f.path);
      });
    }
    collectChildren(state.selectedPath);

    // Store deleted data for undo
    const deletedFields = ds.fields.filter(f => toDelete.includes(f.path));
    const deletedCount = toDelete.length;
    const deletedName = deletedCount === 1 ? field.name : `${deletedCount} fields`;

    // Perform deletion (staged locally — no auto-commit)
    ds.fields = ds.fields.filter(f => !toDelete.includes(f.path));
    rebuildDataset(ds);
    state.selectedPath = null;
    toDelete.forEach(p => markChanged(p, "deleted"));
    renderTree();
    renderEditor();

    // Show undo toast
    Toast.ok(`${deletedName} deleted (staged locally)`, 5000, () => {
      // Undo action
      ds.fields.push(...deletedFields);
      rebuildDataset(ds);
      toDelete.forEach(p => {
        // Restore only if this path wasn't re-marked by another change
        state.pendingChanges.delete(p);
      });
      renderChangesPreview();
      updateSaveButtonState();
      renderTree();
      renderEditor();
      saveDraft();
      Toast.ok(`${deletedName} restored`);
    });
    saveDraft();
  }

  function commitChanges() {
    const n = state.pendingChanges.size;
    if (!n) { Toast.info("No pending changes to commit"); return; }
    commitToGitHub(`${n} field change${n === 1 ? "" : "s"}`, "Update");
  }

  function commitToGitHub(fieldName, action) {
    return new Promise((resolve, reject) => {
      const doCommit = () => {
        const btn = $("commit-btn");
        if (btn) {
          btn.disabled = true;
          btn.textContent = "Committing...";
        }

        const ds = getCurDataset();
        const json = buildJsonFromDataset(ds);
        const filePath = state.mode === "event" ? "data/udm.json" : state.mode === "gti" ? "data/gti.json" : "data/entity.json";

        window.GitHubStore.saveJson(filePath, json, `${action} field: ${fieldName}`)
          .then(() => {
            Toast.ok(`${action} committed to GitHub`);
            clearPendingChanges();
            resolve();
          })
          .catch(err => {
            Toast.err("Commit failed: " + err.message);
            reject(err);
          })
          .finally(() => {
            updateSaveButtonState();
          });
      };

      if (window.GitHubStore?.hasToken?.()) {
        // Has token - commit directly
        doCommit();
      } else {
        // No token - prompt for auth
        Toast.info("GitHub token required to commit");
        
        // Store the commit function to call after auth
        window.pendingCommit = doCommit;
        
        // Show auth modal with callback
        window.openAuthModal(() => {
          // Auth successful, proceed with commit
          window.pendingCommit = null;
          doCommit();
        });
      }
    });
  }

  function rebuildDataset(ds) {
    ds.byPath = {};
    ds.children = {};
    ds.fields.forEach(f => {
      ds.byPath[f.path] = f;
      (ds.children[f.parentPath] = ds.children[f.parentPath] || []).push(f);
    });
    // Sort children for consistent rendering
    Object.keys(ds.children).forEach(k => {
      ds.children[k].sort((a, b) => a.name.localeCompare(b.name));
    });
  }

  function buildJsonFromDataset(ds) {
    const root = {
      _schema_version: ds.meta?.schema || "1.0",
      _udm_version: ds.meta?.udm || "2026-08",
      _updated: new Date().toISOString().slice(0, 10)
    };
    ds.fields.forEach(f => {
      const parts = f.path.split(".");
      let node = root;
      parts.forEach((part, i) => {
        if (i === parts.length - 1) {
          node[part] = {
            _type: f.type,
            _repeated: f.repeated,
            _description: f.description,
            _examples: f.examples,
            _aliases: f.aliases,
            _category: f.category,
            _kind: f.kind
          };
          Object.keys(node[part]).forEach(k => {
            if (node[part][k] === "" || (Array.isArray(node[part][k]) && node[part][k].length === 0)) {
              delete node[part][k];
            }
          });
        } else {
          node[part] = node[part] || { _type: "object" };
          node = node[part];
        }
      });
    });
    return root;
  }

  /* ===================== Public API ===================== */

  const api = { 
    init, setMode, renderTree, renderEditor, selectPath, state,
    persistState, getCurDataset, rebuildDataset, getAllPaths,
    markChanged, saveDraft, commitChanges, renderChangesPreview, discardChanges
  };

  return api;

})();

/* Expose state for other modules */
window.FieldEditorState = {
  data: {},
  getCur: () => window.FieldEditorState.data[window.FieldEditor?.mode || "event"]
};

/* Allow pure logic to be unit-tested in Node */
if (typeof module !== "undefined" && module.exports) {
  module.exports = { FieldEditor };
}