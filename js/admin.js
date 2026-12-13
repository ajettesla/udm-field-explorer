/* admin.js — admin hub + dedicated field editor workspace (#/editor route) */
const Admin = { tab: "fields" };

/* ===================== Admin Hub (#/admin) ===================== */

function renderAdmin() {
  const repoInfo = GitHubStore.getRepoInfo?.() || { owner: "ajettesla", repo: "udm-field-explorer", branch: "main" };
  const hasToken = !!(window.GitHubStore?.hasToken?.());

  return `
    <div class="panel admin-panel">
      <div class="admin-header">
        <h1>Admin <span class="repo-badge">${escHtml(repoInfo.owner)}/${escHtml(repoInfo.repo)}</span></h1>
      </div>

      <div class="admin-cards">
        <div class="admin-card">
          <h2>GitHub Token</h2>
          <p class="admin-card-desc">A fine-grained Personal Access Token with <b>Contents: Read &amp; Write</b>
             access to this repo. It is only needed when you <b>Commit</b> schema changes — editing and
             saving locally never asks for it. Stored in this browser session only.</p>
          <div class="token-status ${hasToken ? "ok" : "warn"}">
            ${hasToken ? "✓ Token set — commits will not prompt for auth." : "✗ No token set — you will be asked when you commit."}
          </div>
          <div class="btn-row">
            <button class="btn primary" id="set-token-btn" type="button">${hasToken ? "Change Token" : "Set Token"}</button>
            ${hasToken ? '<button class="btn secondary" id="clear-token-btn" type="button">Clear Token</button>' : ""}
          </div>
        </div>

        <div class="admin-card">
          <h2>Field Editor</h2>
          <p class="admin-card-desc">Manage the UDM field schema in a dedicated workspace: field tree,
             edit form, and a pending-changes preview. Changes are saved locally first and only pushed
             to GitHub when you explicitly click <b>Commit</b>.</p>
          <div class="btn-row">
            <button class="btn primary" id="open-editor-btn" type="button">Open Field Editor →</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function wireAdminDashboard() {
  const openBtn = $("open-editor-btn");
  if (openBtn) openBtn.onclick = () => navigate("#/editor");

  const setTok = $("set-token-btn");
  if (setTok) setTok.onclick = () => window.openAuthModal?.(() => render());

  const clearTok = $("clear-token-btn");
  if (clearTok) clearTok.onclick = () => {
    GitHubStore.clearToken?.();
    Toast.info("Token cleared");
    render();
  };
}

/* ===================== Field Editor Workspace (#/editor) ===================== */

function renderEditorWorkspace() {
  const hasToken = !!(window.GitHubStore?.hasToken?.());

  return `
    <div class="panel admin-panel editor-workspace">
      <!-- Workspace header bar -->
      <div class="workspace-bar">
        <button class="tool-btn" id="back-to-explorer-btn" type="button" title="Back to the explorer view">← Explorer</button>
        <h1 class="workspace-title">Field Editor</h1>
        <div class="ds-switch" role="group" aria-label="Dataset">
          <button class="tool-btn fe-mode-btn active" data-fe-mode="event" type="button">Events</button>
          <button class="tool-btn fe-mode-btn" data-fe-mode="entity" type="button">Graph</button>
          <button class="tool-btn fe-mode-btn" data-fe-mode="gti" type="button">GTI</button>
        </div>
        <button class="token-chip ${hasToken ? "ok" : "warn"}" id="editor-token-chip" type="button"
                title="${hasToken ? "Token set — click to change" : "No token set — click to set one (needed only for commit)"}">
          ${hasToken ? "🔑 Token set" : "🔒 Set token"}
        </button>
      </div>

      <div class="admin-split">
        <!-- Left Pane: Field Tree + Pending Changes Preview -->
        <div class="field-tree-pane">
          <div class="pane-header">Field Tree</div>
          <div class="tree-toolbar">
            <input type="search" id="tree-search" placeholder="Filter fields..." aria-label="Filter field tree">
            <div class="tree-actions">
              <button class="tool-btn" id="expand-all" title="Expand all">v Expand All</button>
              <button class="tool-btn" id="collapse-all" title="Collapse all">^ Collapse All</button>
              <label class="toggle"><input type="checkbox" id="common-only"> Common only</label>
            </div>
          </div>
          <nav id="field-tree" class="field-tree" role="tree" aria-label="UDM fields"></nav>
          <!-- Pending changes preview (tree format) -->
          <div id="changes-preview" class="changes-preview" hidden></div>
        </div>

        <!-- Right Pane: Field Editor (rendered by FieldEditor) -->
        <div class="field-editor-pane" id="field-editor">
          <!-- Rendered by FieldEditor -->
        </div>
      </div>

      <div class="btn-row workspace-footer" style="padding:12px;">
        <button class="btn primary" id="new-field-btn" type="button">+ New Field</button>
        <span class="field-hint" id="save-hint" style="margin-left:auto;">Save stores locally · Commit pushes to GitHub</span>
      </div>
    </div>
  `;
}

function wireEditorWorkspace() {
  // Workspace header
  const backBtn = $("back-to-explorer-btn");
  if (backBtn) backBtn.onclick = () => navigate("#/");

  // Dataset switcher (Events / Graph / GTI)
  document.querySelectorAll(".fe-mode-btn").forEach(btn => {
    btn.onclick = () => {
      FieldEditor.setMode(btn.dataset.feMode);
      document.querySelectorAll(".fe-mode-btn").forEach(b => b.classList.toggle("active", b === btn));
    };
  });

  const tokenChip = $("editor-token-chip");
  if (tokenChip) tokenChip.onclick = () => window.openAuthModal?.(() => {
    const chip = $("editor-token-chip");
    if (chip) {
      chip.className = "token-chip ok";
      chip.textContent = "🔑 Token set";
      chip.title = "Token set — click to change";
    }
  });

  // Tree toolbar
  const expandAll = $("expand-all");
  const collapseAll = $("collapse-all");
  if (expandAll) expandAll.onclick = () => { FieldEditor.state.expandedPaths = new Set(getAllPaths()); FieldEditor.persistState(); FieldEditor.renderTree(); };
  if (collapseAll) collapseAll.onclick = () => { FieldEditor.state.expandedPaths.clear(); FieldEditor.persistState(); FieldEditor.renderTree(); };

  // New Field button
  const newBtn = $("new-field-btn");
  if (newBtn) newBtn.onclick = () => createNewField();

  // Initialize FieldEditor with retry logic to ensure DOM is ready
  function tryInitFieldEditor(attempts = 0) {
    const maxAttempts = 50; // ~5 seconds max
    // NOTE: parser-path-value and save-draft-btn/commit-btn are rendered
    // dynamically by FieldEditor.renderEditor() once a field is selected —
    // do not wait for them here.
    const requiredElements = ["tree-search", "common-only", "field-tree", "field-editor"];

    const allExist = requiredElements.every(id => document.getElementById(id));

    if (allExist) {
      console.log("[Editor] FieldEditor DOM ready, initializing...");
      FieldEditor.init();
    } else if (attempts < maxAttempts) {
      console.log("[Editor] Waiting for DOM elements...", requiredElements.filter(id => !document.getElementById(id)));
      setTimeout(() => tryInitFieldEditor(attempts + 1), 100);
    } else {
      console.error("[Editor] FieldEditor init timeout - missing elements:", requiredElements.filter(id => !document.getElementById(id)));
    }
  }

  // Start initialization attempt
  tryInitFieldEditor();
}

function getAllPaths() {
  const ds = FieldEditor.getCurDataset?.();
  return ds?.fields?.map(f => f.path) || [];
}

function createNewField() {
  const ds = FieldEditor.getCurDataset?.();
  if (!ds) return;

  // Find a unique name
  let name = "new_field";
  let counter = 1;
  while (ds.byPath[name]) name = "new_field_" + counter++;

  // Create the field locally
  const newField = {
    name, path: name, type: "string", repeated: false,
    kind: "", category: "", description: "",
    examples: [], aliases: [], parentPath: "", hasChildren: false
  };
  ds.fields.push(newField);
  FieldEditor.rebuildDataset(ds);
  FieldEditor.markChanged(newField.path, "added");
  FieldEditor.renderTree();
  FieldEditor.selectPath(newField.path);
  FieldEditor.saveDraft();
  Toast.info("New field created — fill in details, then Save and Commit");
}

/* ===================== Helpers ===================== */

function $(id) { return document.getElementById(id); }

function escHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/* Expose for FieldEditor */
window.Admin = Admin;

/* Allow pure logic to be unit-tested in Node */
if (typeof module !== "undefined" && module.exports) {
  module.exports = { Admin };
}
