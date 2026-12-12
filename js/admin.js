/* admin.js — token-gated admin panel with graphical field editor */
const Admin = { tab: "fields" };

/* ===================== Admin Entry Point ===================== */

function renderAdmin() {
  const hasToken = GitHubStore.hasToken();
  const repoInfo = GitHubStore.getRepoInfo?.() || { owner: "ajettesla", repo: "udm-field-explorer", branch: "main" };

  // Force token tab if no token
  if (!hasToken && Admin.tab === "fields") Admin.tab = "token";

  const tabs = [
    { key: "fields", label: "Fields", icon: "📋", requiresToken: true },
    { key: "token", label: "Token", icon: "🔑", requiresToken: false }
  ];

  const tabBar = tabs.map(t => {
    const disabled = t.requiresToken && !hasToken;
    const active = Admin.tab === t.key;
    return `<button class="admin-tab ${active ? "active" : ""} ${disabled ? "disabled" : ""}" 
                data-atab="${t.key}" ${disabled ? "disabled" : ""}>
      <span class="tab-icon">${t.icon}</span> ${t.label}
    </button>`;
  }).join("");

  let body = "";
  if (Admin.tab === "fields") body = renderFieldsTab(hasToken);
  else if (Admin.tab === "token") body = renderTokenTab(repoInfo);

  return `
    <div class="panel admin-panel">
      <div class="admin-header">
        <h1>Admin <span class="repo-badge">${escHtml(repoInfo.owner)}/${escHtml(repoInfo.repo)}</span></h1>
        ${!GitHubStore.hasToken() ? 
          '<div class="msg info">No GitHub token — add one in the <b>Token</b> tab to enable saving.</div>' : 
          '<div class="msg ok">✓ Token active — changes commit to GitHub automatically.</div>'
        }
      </div>
      <div class="admin-tabs">${tabBar}</div>
      ${body}
    </div>
  `;
}

function renderFieldsTab(hasToken) {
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

function renderTokenTab(repoInfo) {
  const has = GitHubStore.hasToken();
  return `
    <div class="token-panel">
      <h2>🔑 GitHub Write Token</h2>
      <div class="msg info">
        Saving changes commits to <code>${escHtml(repoInfo.owner)}/${escHtml(repoInfo.repo)}</code> (branch: <code>${escHtml(repoInfo.branch || "main")}</code>).
        Requires a <b>fine-grained Personal Access Token</b> with <b>Contents: Read &amp; Write</b> on this repo.
      </div>
      <div class="field">
        <label>Personal Access Token</label>
        <input id="gh-token" type="password" placeholder="${has ? "•••••••• (token set)" : "github_pat_..."}" />
      </div>
      <div class="btn-row">
        <button class="btn primary" id="verify-token">Verify Access</button>
        ${has ? '<button class="btn danger" id="clear-token">Clear Token</button>' : ''}
      </div>
      <div id="token-result"></div>
    </div>
  `;
}

/* ===================== Admin Event Wiring ===================== */

function wireAdminDashboard() {
  // Tab switching
  document.querySelectorAll("[data-atab]").forEach(tab => {
    tab.addEventListener("click", () => {
      Admin.tab = tab.dataset.atab;
      render();
    });
  });

  // Initialize FieldEditor for Fields tab
  if (Admin.tab === "fields") {
    initFieldsTab();
  }

  // Wire Token tab
  if (Admin.tab === "token") wireTokenTab();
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

  // Re-initialize FieldEditor with current DOM
  FieldEditor.init();
}

function getAllPaths() {
  const ds = FieldEditor.getCurDataset?.();
  return ds?.fields?.map(f => f.path) || [];
}

function createNewField() {
  // Select a temporary "new" state - we'll create a temporary field entry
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

function wireTokenTab() {
  const saveBtn = $("save-token");
  const verifyBtn = $("verify-token");
  const clearBtn = $("clear-token");
  const tokenInput = $("gh-token");
  const resultBox = $("token-result");

  if (saveBtn) {
    saveBtn.onclick = () => {
      const token = tokenInput?.value?.trim();
      if (!token) { Toast.err("Paste a token first."); return; }
      GitHubStore.setToken(token);
      Toast.ok("Token saved for this session.");
      render(); // Re-render to show Fields tab
    };
  }

  if (verifyBtn) {
    verifyBtn.onclick = async () => {
      const inp = tokenInput?.value?.trim();
      if (inp) GitHubStore.setToken(inp);
      resultBox.innerHTML = '<div class="msg info">Checking…</div>';
      try {
        const res = await GitHubStore.verifyToken();
        if (res.ok) {
          resultBox.innerHTML = `<div class="msg ok">✓ Write access confirmed to ${escHtml(res.user)}.</div>`;
          Toast.ok("Token verified!");
          setTimeout(() => render(), 1000); // Switch to Fields tab
        } else {
          resultBox.innerHTML = `<div class="msg err">✗ ${escHtml(res.error)}</div>`;
          Toast.err(res.error);
        }
      } catch (e) {
        resultBox.innerHTML = `<div class="msg err">✗ ${escHtml(e.message)}</div>`;
        Toast.err(e.message);
      }
    };
  }

  if (clearBtn) {
    clearBtn.onclick = () => {
      GitHubStore.clearToken();
      Toast.info("Token cleared.");
      render();
    };
  }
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