/* admin.js — token-gated admin panel with graphical field editor (Fields tab only) */
const Admin = { tab: "fields" };

/* ===================== Admin Entry Point ===================== */

function renderAdmin() {
  const repoInfo = GitHubStore.getRepoInfo?.() || { owner: "ajettesla", repo: "udm-field-explorer", branch: "main" };

  return `
    <div class="panel admin-panel">
      <div class="admin-header">
        <h1>Admin <span class="repo-badge">${escHtml(repoInfo.owner)}/${escHtml(repoInfo.repo)}</span></h1>
        <div class="msg ok">✓ Token active — changes commit to GitHub automatically.</div>
      </div>
      ${renderFieldsTab()}
    </div>
  `;
}

function renderFieldsTab() {
  return `
    <div class="admin-split">
      <!-- Left Pane: Field Tree -->
      <div class="field-tree-pane">
        <div class="tree-toolbar">
          <input type="search" id="tree-search" placeholder="Filter fields..." aria-label="Filter field tree">
          <div class="tree-actions">
            <button class="tool-btn" id="expand-all" title="Expand all">▼ Expand All</button>
            <button class="tool-btn" id="collapse-all" title="Collapse all">▲ Collapse All</button>
            <label class="toggle"><input type="checkbox" id="common-only"> Common only</label>
          </div>
        </div>
        <nav id="field-tree" class="field-tree" role="tree" aria-label="UDM fields"></nav>
      </div>

      <!-- Right Pane: Field Editor -->
      <div class="field-editor-pane" id="field-editor">
        <!-- Rendered by FieldEditor -->
      </div>
    </div>

    <div class="btn-row" style="margin-top:16px;padding:0 12px;">
      <button class="btn primary" id="new-field-btn">+ New Field</button>
      <span class="field-hint" id="save-hint" style="margin-left:auto;"></span>
    </div>
  `;
}

/* ===================== Admin Event Wiring ===================== */

function wireAdminDashboard() {
  // Initialize FieldEditor for Fields tab
  initFieldsTab();
}

function initFieldsTab() {
  // Initialize FieldEditor with current mode
  FieldEditor.setMode(window.FieldEditor?.mode || "event");

  // New Field button
  const newBtn = $("new-field-btn");
  if (newBtn) {
    newBtn.onclick = () => createNewField();
  }

  // Tree toolbar
  const expandAll = $("expand-all");
  const collapseAll = $("collapse-all");
  if (expandAll) expandAll.onclick = () => { FieldEditor.state.expandedPaths = new Set(getAllPaths()); FieldEditor.persistState(); FieldEditor.renderTree(); };
  if (collapseAll) collapseAll.onclick = () => { FieldEditor.state.expandedPaths.clear(); FieldEditor.persistState(); FieldEditor.renderTree(); };

  // Initialize FieldEditor with retry logic to ensure DOM is ready
  function tryInitFieldEditor(attempts = 0) {
    const maxAttempts = 50; // ~5 seconds max
    // NOTE: parser-path-value and save-field-btn are rendered dynamically by
    // FieldEditor.renderEditor() once a field is selected — do not wait for them.
    const requiredElements = ["tree-search", "common-only", "field-tree", "field-editor"];
    
    const allExist = requiredElements.every(id => document.getElementById(id));
    
    if (allExist) {
      console.log("[Admin] FieldEditor DOM ready, initializing...");
      FieldEditor.init();
    } else if (attempts < maxAttempts) {
      console.log("[Admin] Waiting for DOM elements...", requiredElements.filter(id => !document.getElementById(id)));
      setTimeout(() => tryInitFieldEditor(attempts + 1), 100);
    } else {
      console.error("[Admin] FieldEditor init timeout - missing elements:", requiredElements.filter(id => !document.getElementById(id)));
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
  FieldEditor.state.isDirty = true;
  FieldEditor.renderTree();
  FieldEditor.selectPath(newField.path);
  Toast.info("New field created — fill in details and save");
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