#!/usr/bin/env node
/* ============================================================
   enrich-udm.js — Enrich data/udm.json + data/entity.json from
   the official Google SecOps UDM field list documentation.

   Source (L1 specification, per DE-skill grounding mandate):
     https://docs.cloud.google.com/chronicle/docs/reference/udm-field-list

   What it does:
     1. Fetches the doc (markdown version: append .md.txt)
     2. Parses every "### TypeName" field table and enum table
     3. Recursively expands message types into a field tree
        (cycle-guarded), starting from the UDM Event and Entity roots
     4. Deep-merges MISSING fields into the data files — existing
        fields, examples, categories, kinds are never overwritten
     5. Stamps _updated and prints an added/skipped summary

   Usage:
     node tools/enrich-udm.js            # apply + write files
     node tools/enrich-udm.js --dry-run  # report only, no writes
   ============================================================ */

"use strict";

const fs = require("fs");
const path = require("path");

const DOC_URL = "https://docs.cloud.google.com/chronicle/docs/reference/udm-field-list.md.txt";
const DOC_PAGE = "https://docs.cloud.google.com/chronicle/docs/reference/udm-field-list";
const ROOT = path.join(__dirname, "..");

const DRY_RUN = process.argv.includes("--dry-run");

/* -------------------- fetch -------------------- */

async function fetchDoc() {
  const res = await fetch(DOC_URL, { headers: { Accept: "text/plain, text/markdown, */*" } });
  if (!res.ok) throw new Error("Doc fetch failed: HTTP " + res.status);
  return res.text();
}

/* -------------------- parse markdown -------------------- */

// Extract visible text + href from a markdown cell like [Metadata](#Metadata)
// or "[Metadata.EventType](url) (Enumerated list)" with trailing text.
function parseCell(cell) {
  const c = cell.trim();
  const m = /^\[([^\]]+)\]\(([^)]*)\)/.exec(c);
  if (m) return { text: m[1].trim(), href: m[2].trim(), rest: c.slice(m[0].length).trim() };
  return { text: c, href: "", rest: "" };
}

// Anchor → type/message/enum name, e.g. "...#Metadata.EventType" → "Metadata.EventType"
function anchorName(href) {
  const m = /#([A-Za-z][A-Za-z0-9_.]*)\s*$/.exec(href || "");
  return m ? m[1] : null;
}

const PRIMITIVE = new Set(["string", "int32", "int64", "uint32", "uint64", "float", "double", "bool", "boolean", "bytes"]);

function normType(cell) {
  const { text, href } = parseCell(cell);
  const lower = text.toLowerCase();

  if (/google\.protobuf\.timestamp/i.test(text)) return { type: "timestamp" };
  if (/google\.protobuf\.struct/i.test(text)) return { type: "object", desc: text };
  if (/google\.type\.interval/i.test(text)) return { type: "object", desc: text };
  if (/enumerated list/i.test(text + " " + (parseCell(cell).rest || "")) || /enumerated list/i.test(cell)) {
    const name = anchorName(href) || text;
    return { type: "enum", enumRef: name };
  }
  if (PRIMITIVE.has(lower)) return { type: lower === "boolean" ? "bool" : lower };

  // Message reference (internal anchor or bare name)
  const anchor = anchorName(href);
  if (anchor) return { type: "object", messageRef: anchor };
  if (types[text] && types[text].kind === "message") return { type: "object", messageRef: text };
  return { type: "object" };
}

let types = {}; // name → { kind: "message"|"enum", fields: [], enumValues: [] }

function parseDoc(text) {
  types = {};
  const lines = text.split(/\r?\n/);
  let current = null;
  let tableKind = null; // "fields" | "enums" | null

  for (const raw of lines) {
    const line = raw.trim();

    const h = /^###\s+(.+)$/.exec(line);
    if (h) {
      const title = h[1].trim();
      current = { name: title, kind: null, fields: [], enumValues: [] };
      types[title] = current;
      tableKind = null;
      continue;
    }

    if (!current || !line.startsWith("|")) continue;

    // Header row decides table kind
    if (/^\|\s*Field Name\s*\|/i.test(line)) { tableKind = "fields"; current.kind = "message"; continue; }
    if (/^\|\s*Enum Value\s*\|/i.test(line)) { tableKind = "enums"; current.kind = "enum"; continue; }
    if (/^\|[\s-|]+\|$/.test(line)) continue; // separator row

    const cells = line.split("|").slice(1, -1); // drop leading/trailing empties
    if (tableKind === "fields" && cells.length >= 4) {
      const nameCell = parseCell(cells[0]);
      const name = nameCell.text.replace(/[*`]/g, "");
      if (!name || name.startsWith("-")) continue;
      const type = normType(cells[1]);
      const label = cells[2].trim().toLowerCase();
      const desc = parseCell(cells[3]).text.replace(/\[\^\d+\^\]/g, "").trim();
      current.fields.push({ name, ...type, repeated: label.includes("repeated"), description: desc });
    } else if (tableKind === "enums" && cells.length >= 3) {
      const value = parseCell(cells[0]).text.replace(/[*`\\]/g, "");
      if (!value) continue;
      const desc = parseCell(cells[2]).text.trim();
      current.enumValues.push(desc ? `${value}` : value); // keep enum names for _examples
    }
  }

  // Mark kinds
  for (const t of Object.values(types)) if (!t.kind) t.kind = t.fields.length ? "message" : "enum";
}

/* -------------------- expand to tree -------------------- */

const MAX_DEPTH = 7;

function buildNode(messageName, ancestors, depth) {
  const t = types[messageName];
  if (!t || t.kind !== "message") return null;
  if (ancestors.includes(messageName) || depth > MAX_DEPTH) {
    return { _type: "object", _description: "(recursive or deep reference — see UDM field list)" };
  }
  const node = {};
  for (const f of t.fields) {
    const child = fieldNode(f, [...ancestors, messageName], depth);
    if (child) node[f.name] = child;
  }
  return node;
}

function fieldNode(f, ancestors, depth) {
  if (f.type === "object" && f.messageRef) {
    const child = buildNode(f.messageRef, ancestors, depth + 1);
    if (child) {
      if (f.repeated) child._repeated = true;
      if (f.description && !child._description) child._description = f.description;
      child._reference = DOC_PAGE + "#" + f.messageRef;
      return child;
    }
  }
  const n = { _type: f.type === "enum" ? "enum" : f.type };
  if (f.repeated) n._repeated = true;
  if (f.description) n._description = f.description;
  n._reference = DOC_PAGE;
  if (n._type === "enum" && f.enumRef) {
    let et = types[f.enumRef];
    if (!et) {
      const leaf = f.enumRef.split(".").pop();
      et = Object.entries(types).find(([k, v]) => v.kind === "enum" && (k === f.enumRef || k.endsWith("." + leaf)));
      et = et ? et[1] : null;
    }
    if (et && et.enumValues && et.enumValues.length) n._examples = et.enumValues.slice(0, 10);
  }
  return n;
}

/* UDM Event data model roots (from the doc's top-level UDM table) */
const EVENT_ROOTS = {
  metadata: "Metadata",
  principal: "Noun",
  src: "Noun",
  target: "Noun",
  intermediary: "Noun",
  observer: "Noun",
  about: "Noun",
  security_result: "SecurityResult",
  network: "Network",
  extensions: "Extensions",
  grouped: "GroupedFields"
};

/* -------------------- merge (add missing only) -------------------- */

function mergeMissing(existing, addition, stats) {
  // For enum fields: documented enum values are authoritative. Replace
  // fabricated/stale _examples when none of the current ones are real values.
  if (addition._type === "enum" && Array.isArray(addition._examples) && addition._examples.length) {
    const cur = Array.isArray(existing._examples) ? existing._examples : [];
    const docSet = new Set(addition._examples);
    if (!cur.length || !cur.some(e => docSet.has(e))) {
      existing._examples = addition._examples;
      if (existing._type !== "enum") existing._type = "enum";
      stats.enumFixed = (stats.enumFixed || 0) + 1;
    }
  }
  for (const [k, v] of Object.entries(addition)) {
    if (k.startsWith("_")) {
      // Fill metadata that the docs provide but the file lacks
      if (!(k in existing)) { existing[k] = v; if (k === "_description") stats.descFilled++; }
      continue;
    }
    if (!(k in existing)) {
      existing[k] = v;
      stats.added++;
    } else if (typeof existing[k] === "object" && existing[k] !== null && !Array.isArray(existing[k]) &&
               typeof v === "object" && v !== null && !Array.isArray(v)) {
      mergeMissing(existing[k], v, stats);
    } else {
      stats.skipped++;
    }
  }
}

/* -------------------- main -------------------- */

async function main() {
  console.log("Fetching UDM field list doc…");
  const text = await fetchDoc();
  console.log(`Doc fetched: ${(text.length / 1024).toFixed(0)} KB`);
  parseDoc(text);

  const msgCount = Object.values(types).filter(t => t.kind === "message").length;
  const enumCount = Object.values(types).filter(t => t.kind === "enum").length;
  console.log(`Parsed ${msgCount} message types, ${enumCount} enum types`);

  // Expand event + entity trees
  const eventTree = {};
  for (const [path, msg] of Object.entries(EVENT_ROOTS)) {
    const node = buildNode(msg, [], 0);
    if (node) eventTree[path] = node;
  }
  // Entity message expands its own fields (metadata, entity, relations, …)
  const entityTree = { entity: buildNode("Entity", [], 0) };

  if (process.env.ENRICH_DEBUG) {
    console.log("eventTree roots:", Object.keys(eventTree).join(", "));
    console.log("eventTree size:", JSON.stringify(eventTree).length, "bytes");
    console.log("principal keys:", Object.keys(eventTree.principal || {}).join(", "));
    console.log("metadata JSON:", JSON.stringify(eventTree.metadata).slice(0, 300));
    console.log("Noun fields parsed:", types["Noun"]?.fields?.length);
    console.log("sample Noun field:", JSON.stringify(types["Noun"]?.fields?.[1]));
    const tNoun = buildNode("Noun", [], 0);
    console.log("direct buildNode(Noun) size:", JSON.stringify(tNoun || {}).length, "keys:", Object.keys(tNoun || {}).length);
  }

  // Merge into data files
  const udmPath = path.join(ROOT, "data", "udm.json");
  const entityPath = path.join(ROOT, "data", "entity.json");
  const udm = JSON.parse(fs.readFileSync(udmPath, "utf8"));
  const entity = JSON.parse(fs.readFileSync(entityPath, "utf8"));

  const stats = { added: 0, skipped: 0, descFilled: 0 };
  mergeMissing(udm, eventTree, stats);
  const estats = { added: 0, skipped: 0, descFilled: 0 };
  mergeMissing(entity, entityTree, estats);

  const today = new Date().toISOString().slice(0, 10);
  udm._updated = today;
  entity._updated = today;

  console.log(`\nudm.json    → +${stats.added} fields (${stats.descFilled} descriptions filled, ${stats.enumFixed || 0} enum examples corrected, ${stats.skipped} conflicts kept as-is)`);
  console.log(`entity.json → +${estats.added} fields (${estats.descFilled} descriptions filled, ${estats.enumFixed || 0} enum examples corrected, ${estats.skipped} conflicts kept as-is)`);

  if (DRY_RUN) {
    console.log("\n--dry-run: files NOT written.");
    return;
  }

  fs.writeFileSync(udmPath, JSON.stringify(udm, null, 2) + "\n");
  fs.writeFileSync(entityPath, JSON.stringify(entity, null, 2) + "\n");
  console.log("\nWrote data/udm.json and data/entity.json");
}

main().catch(e => { console.error("enrich-udm failed:", e.message); process.exit(1); });
