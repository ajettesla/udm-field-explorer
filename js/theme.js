/* theme.js — Theme Manager with 5 built-in themes + custom theme support */
const ThemeManager = (() => {
  const STORAGE_KEY = "udmfe.theme";
  const CUSTOM_STORAGE_KEY = "udmfe.customTheme";

  const BUILTIN_THEMES = [
    { id: "light", name: "Light", icon: "☀️" },
    { id: "dark", name: "Dark", icon: "🌙" },
    { id: "high-contrast", name: "High Contrast", icon: "⚫" },
    { id: "sepia", name: "Sepia", icon: "📄" },
    { id: "ocean", name: "Ocean", icon: "🌊" },
    { id: "custom", name: "Custom", icon: "🎨", isCustom: true }
  ];

  const THEME_VARS = [
    "--bg", "--bg-elev", "--fg", "--muted", "--accent", "--accent2",
    "--danger", "--card", "--border", "--code-bg", "--shadow"
  ];

  let currentTheme = "dark";
  let customColors = {};

  const defaultCustomColors = {
    "--bg": "#0b0d10",
    "--bg-elev": "#111418",
    "--fg": "#e8eaf0",
    "--muted": "#8b92a0",
    "--accent": "#00d4aa",
    "--accent2": "#6366f1",
    "--danger": "#f87171",
    "--card": "#151920",
    "--border": "#252a33",
    "--code-bg": "#0a0d11",
    "--shadow": "0 4px 24px rgba(0,0,0,.4)"
  };

  function getThemeIcon(themeId) {
    const theme = BUILTIN_THEMES.find(t => t.id === themeId);
    return theme?.icon || "🎨";
  }

  function getThemeName(themeId) {
    const theme = BUILTIN_THEMES.find(t => t.id === themeId);
    return theme?.name || themeId;
  }

  function loadCustomColors() {
    try {
      const saved = localStorage.getItem(CUSTOM_STORAGE_KEY);
      if (saved) customColors = JSON.parse(saved);
      else customColors = { ...defaultCustomColors };
    } catch {
      customColors = { ...defaultCustomColors };
    }
  }

  function saveCustomColors() {
    localStorage.setItem(CUSTOM_STORAGE_KEY, JSON.stringify(customColors));
  }

  function applyCustomColors() {
    const root = document.documentElement;
    THEME_VARS.forEach(v => {
      if (customColors[v]) root.style.setProperty(v, customColors[v]);
    });
    document.documentElement.setAttribute("data-theme", "custom");
  }

  function applyTheme(themeId) {
    if (themeId === "custom") {
      loadCustomColors();
      applyCustomColors();
    } else {
      // Remove any custom inline styles
      const root = document.documentElement;
      THEME_VARS.forEach(v => root.style.removeProperty(v));
      document.documentElement.setAttribute("data-theme", themeId);
    }
    currentTheme = themeId;
    localStorage.setItem(STORAGE_KEY, themeId);
    updateUI();
  }

  function cycle() {
    const builtin = BUILTIN_THEMES.filter(t => !t.isCustom);
    const idx = builtin.findIndex(t => t.id === currentTheme);
    const next = builtin[(idx + 1) % builtin.length];
    applyTheme(next.id);
    Toast.info(`Theme: ${next.icon} ${next.name}`);
  }

  function updateUI() {
    // Update theme selector button
    const btn = $("theme-selector-btn");
    const nameEl = $("theme-name");
    const iconEl = $("theme-icon");
    if (btn && nameEl && iconEl) {
      const theme = BUILTIN_THEMES.find(t => t.id === currentTheme);
      if (theme) {
        nameEl.textContent = theme.name;
        iconEl.textContent = theme.icon;
      }
    }

    // Update dropdown active state
    document.querySelectorAll(".theme-option:not(.custom)").forEach(opt => {
      const active = opt.dataset.theme === currentTheme;
      opt.style.fontWeight = active ? "600" : "400";
      opt.style.color = active ? "var(--accent)" : "";
    });
  }

  function init() {
    // Load saved theme
    const saved = localStorage.getItem("udmfe.theme");
    if (saved) {
      currentTheme = saved;
      if (saved === "custom") loadCustomColors();
    }
    applyTheme(currentTheme);
    bindCustomEditor();
    console.log("[ThemeManager] Initialized with theme:", currentTheme);
  }

  function bindCustomEditor() {
    const openBtn = document.querySelector(".custom-picker-btn");
    const modal = document.getElementById("custom-theme-editor");
    const form = document.getElementById("custom-theme-form");
    const closeBtn = document.querySelector("#custom-theme-editor .modal-close");
    const saveBtn = document.getElementById("save-custom-theme");
    const cancelBtn = document.getElementById("cancel-custom-theme");
    const presetBtns = document.querySelectorAll(".theme-preset-btn");

    if (openBtn) {
      openBtn.addEventListener("click", e => {
        e.stopPropagation();
        openCustomEditor();
      });
    }

    if (closeBtn) closeBtn.addEventListener("click", closeCustomEditor);
    if (cancelBtn) cancelBtn.addEventListener("click", closeCustomEditor);
    if (saveBtn) saveBtn.addEventListener("click", saveCustomTheme);
    if (form) form.addEventListener("submit", e => { e.preventDefault(); saveCustomTheme(); });

    // Color input sync
    document.querySelectorAll(".theme-color-item").forEach(item => {
      const colorInput = item.querySelector('input[type="color"]');
      const textInput = item.querySelector('input[type="text"]');
      const varName = item.dataset.var;

      if (colorInput && textInput) {
        colorInput.addEventListener("input", () => {
          textInput.value = colorInput.value;
          customColors[varName] = colorInput.value;
          // Live preview
          document.documentElement.style.setProperty(varName, colorInput.value);
        });
        textInput.addEventListener("input", () => {
          if (/^#[0-9a-fA-F]{6}$/.test(textInput.value)) {
            colorInput.value = textInput.value;
            customColors[varName] = textInput.value;
            document.documentElement.style.setProperty(varName, textInput.value);
          }
        });
      }
    });

    // Preset buttons
    presetBtns.forEach(btn => {
      btn.addEventListener("click", () => {
        const preset = btn.dataset.preset;
        applyPreset(preset);
      });
    });

    // Close on overlay click
    const customThemeModal = document.getElementById("custom-theme-editor");
    if (customThemeModal) {
      customThemeModal.addEventListener("click", e => {
        if (e.target === customThemeModal) closeCustomEditor();
      });
    }
  }

  function openCustomEditor() {
    loadCustomColors();
    // Update all color inputs
    document.querySelectorAll(".theme-color-item").forEach(item => {
      const varName = item.dataset.var;
      const colorInput = item.querySelector('input[type="color"]');
      const textInput = item.querySelector('input[type="text"]');
      if (colorInput && customColors[varName]) colorInput.value = customColors[varName];
      if (textInput && customColors[varName]) textInput.value = customColors[varName];
    });
    const editorModal = document.getElementById("custom-theme-editor");
    if (editorModal) editorModal.hidden = false;
  }

  function closeCustomEditor() {
    const editorModal = document.getElementById("custom-theme-editor");
    if (editorModal) editorModal.hidden = true;
    // Restore current theme preview
    if (currentTheme === "custom") {
      applyCustomColors();
    } else {
      THEME_VARS.forEach(v => document.documentElement.style.removeProperty(v));
      document.documentElement.setAttribute("data-theme", currentTheme);
    }
  }

  function saveCustomTheme() {
    // Save current input values to customColors
    document.querySelectorAll(".theme-color-item").forEach(item => {
      const varName = item.dataset.var;
      const colorInput = item.querySelector('input[type="color"]');
      if (colorInput) customColors[varName] = colorInput.value;
    });
    saveCustomColors();
    applyCustomColors();
    currentTheme = "custom";
    localStorage.setItem(STORAGE_KEY, "custom");
    updateUI();
    closeCustomEditor();
    Toast.ok("Custom theme saved!");
  }

  function applyPreset(preset) {
    const presets = {
      dark: defaultCustomColors,
      light: {
        "--bg": "#f8fafc", "--bg-elev": "#fff", "--fg": "#1e293b", "--muted": "#64748b",
        "--accent": "#059669", "--accent2": "#4f46e5", "--danger": "#dc2626",
        "--card": "#fff", "--border": "#e2e8f0", "--code-bg": "#f1f5f9",
        "--shadow": "0 4px 24px rgba(0,0,0,.08)"
      },
      highContrast: {
        "--bg": "#000000", "--bg-elev": "#0a0a0a", "--fg": "#ffffff", "--muted": "#cccccc",
        "--accent": "#00ff00", "--accent2": "#ffff00", "--danger": "#ff0000",
        "--card": "#0a0a0a", "--border": "#ffffff", "--code-bg": "#000000",
        "--shadow": "0 4px 24px rgba(255,255,255,.1)"
      },
      sepia: {
        "--bg": "#fdf6e3", "--bg-elev": "#f5e8c8", "--fg": "#3c2e1e", "--muted": "#8b7a5c",
        "--accent": "#8b5a00", "--accent2": "#5a3d00", "--danger": "#8b0000",
        "--card": "#fdf6e3", "--border": "#c9b896", "--code-bg": "#ede0c0",
        "--shadow": "0 4px 24px rgba(60,46,30,.15)"
      },
      ocean: {
        "--bg": "#0a1628", "--bg-elev": "#112240", "--fg": "#e0f0ff", "--muted": "#88aacc",
        "--accent": "#00d4ff", "--accent2": "#6366f1", "--danger": "#ff6b6b",
        "--card": "#172a45", "--border": "#1e3a5f", "--code-bg": "#081830",
        "--shadow": "0 4px 24px rgba(10,22,40,.5)"
      }
    };

    const presetColors = presets[preset];
    if (!presetColors) return;

    Object.entries(presetColors).forEach(([varName, value]) => {
      customColors[varName] = value;
      const colorInput = document.querySelector(`.theme-color-item[data-var="${varName}"] input[type="color"]`);
      const textInput = document.querySelector(`.theme-color-item[data-var="${varName}"] input[type="text"]`);
      if (colorInput) colorInput.value = value;
      if (textInput) textInput.value = value;
      document.documentElement.style.setProperty(varName, value);
    });
    customColors = { ...presetColors };
  }

  function escHtml(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function $(id) { return document.getElementById(id); }

  // Expose publicly
  return { init, apply: applyTheme, cycle, current: () => currentTheme, openCustomEditor, closeCustomEditor };

})();

/* Expose globally */
window.ThemeManager = ThemeManager;

/* Allow pure logic to be unit-tested in Node */
if (typeof module !== "undefined" && module.exports) {
  module.exports = { ThemeManager };
}