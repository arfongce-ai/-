// 화면 언어 전환(한국어 원문 → 영어).
//
// 원칙: 앱 내부 데이터·판정 로직·저장 기록은 항상 한국어 원문을 그대로 쓴다.
// 동작 이름("막기", "차기" 등)으로 동작 종류를 판정하는 코드가 많아서, 원본을 영어로 바꾸면
// 분석 결과가 달라진다. 그래서 번역은 화면(DOM·캔버스·알림창)에 나가는 순간에만 한다.
//
// 번역문은 i18n-en.mjs 한 곳에만 둔다. 번역이 없는 문구는 한국어 그대로 보인다.
// 누락 검사: npm run i18n:check
import { UI_TEXT, translateTechniqueName } from "./i18n-en.mjs";

const HANGUL = /[가-힣]/;
const STORAGE_KEY = "poomsae_ui_language";
const ATTRIBUTES = ["aria-label", "title", "placeholder", "alt"];

// ── 번역기 ──
const PATTERNS = Object.keys(UI_TEXT)
  .filter((key) => /\{\d+\}/.test(key))
  .map((key) => {
    const slots = [];
    const source = key.split(/(\{\d+\})/).map((part) => {
      const slot = part.match(/^\{(\d+)\}$/);
      if (slot) { slots.push(slot[1]); return "([\\s\\S]*?)"; }
      return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+");
    }).join("");
    const literals = key.split(/\{\d+\}/);
    return {
      regex: new RegExp(`^${source}$`),
      slots,
      target: UI_TEXT[key],
      probe: literals.reduce((a, b) => (b.length > a.length ? b : a), "").trim().split(" ")[0],
      weight: literals.join("").length
    };
  })
  .filter((pattern) => HANGUL.test(pattern.target) === false)
  .sort((a, b) => b.weight - a.weight);

const cache = new Map();
const missing = new Set();

function lookup(text, depth) {
  if (!HANGUL.test(text)) return text;
  if (Object.prototype.hasOwnProperty.call(UI_TEXT, text)) return UI_TEXT[text];
  const direct = translateTechniqueName(text) || matchPattern(text, depth, true);
  if (direct) return direct;
  // "👍 잘 보는 것…"처럼 앞에 기호가 붙은 문구는 기호를 떼고 찾는다.
  const mark = text.match(/^[^\p{L}\p{N}\s([{"'‘“{]+\s*/u);
  if (mark && mark[0].length < text.length) {
    const rest = lookup(text.slice(mark[0].length), depth + 1);
    if (rest && !HANGUL.test(rest)) return mark[0] + rest;
  }
  return splitAndJoin(text, depth);
}

function matchPattern(text, depth, strict) {
  if (depth > 5) return "";
  for (const pattern of PATTERNS) {
    if (pattern.probe && !text.includes(pattern.probe)) continue;
    // 고정 글자가 너무 적은 틀은 사용자 글(파일명 등)을 잘못 잡을 수 있어 느슨한 대조에는 쓰지 않는다.
    if (!strict && pattern.weight < 5) continue;
    const found = text.match(pattern.regex);
    if (!found) continue;
    const values = {};
    let complete = true;
    pattern.slots.forEach((slot, index) => {
      const raw = found[index + 1];
      const value = convert(raw, depth + 1);
      if (HANGUL.test(value)) complete = false;
      values[slot] = value;
    });
    if (strict && !complete) continue;
    return pattern.target.replace(/\{(\d+)\}/g, (_, slot) => values[slot] ?? "");
  }
  return "";
}

// 여러 문장을 이어 붙인 문구는 가장 긴 덩어리부터 번역해 다시 잇는다.
const SEPARATOR = /([.!?…]+(?=\s)|\n+|\*\*|\s+[-·|/→—+]\s+|\s*[·,]\s*|:\s+|:(?=\*|$)|^[-·]\s+|\s*[()[\]]\s*)/;
function splitAndJoin(text, depth) {
  if (depth > 5) return "";
  const parts = text.split(SEPARATOR).filter((part) => part !== "");
  if (parts.length < 2 || parts.length > 160) return "";
  let output = "";
  let index = 0;
  while (index < parts.length) {
    let taken = 0;
    for (let size = Math.min(parts.length - index, 40); size > 0; size -= 1) {
      const raw = parts.slice(index, index + size).join("");
      if (raw === text || !HANGUL.test(raw)) continue;
      const lead = raw.match(/^\s*/)[0];
      const tail = raw.slice(lead.length).match(/\s*$/)[0];
      const core = raw.trim().replace(/\s+/g, " ");
      const hit = Object.prototype.hasOwnProperty.call(UI_TEXT, core)
        ? UI_TEXT[core]
        : translateTechniqueName(core) || matchPattern(core, depth + 1, true);
      if (hit) { output += lead + hit + tail; taken = size; break; }
    }
    if (!taken) { output += parts[index]; taken = 1; }
    index += taken;
  }
  return output === text ? "" : output;
}

function convert(value, depth = 0) {
  const text = String(value ?? "");
  if (!HANGUL.test(text)) return text;
  if (cache.has(text)) return cache.get(text);
  const lead = text.match(/^\s*/)[0];
  const tail = text.slice(lead.length).match(/\s*$/)[0];
  const core = text.trim().replace(/[ \t\r\n]+/g, " ");
  let result = lookup(core, depth);
  if (!result && depth === 0) result = matchPattern(core, 0, false);
  const output = result ? lead + result + tail : text;
  if (depth === 0) {
    if (HANGUL.test(output)) missing.add(core);
    if (cache.size > 6000) cache.clear();
    cache.set(text, output);
  }
  return output;
}

export function translate(value) {
  const text = String(value ?? "");
  // 줄바꿈이 있는 글(텍스트 리포트·알림창)은 줄 단위로 번역해 줄 모양을 지킨다.
  return /\n/.test(text.trim()) ? text.split("\n").map((line) => convert(line)).join("\n") : convert(text);
}

export function missingTexts() { return [...missing]; }

// ── 화면 적용 ──
function initialLanguage() {
  let saved = "";
  try { saved = localStorage.getItem(STORAGE_KEY) || ""; } catch { /* 저장소를 못 쓰면 기기 언어를 따른다 */ }
  if (saved === "ko" || saved === "en") return saved;
  return /^ko\b/i.test(navigator.language || "ko") ? "ko" : "en";
}

function installUi() {
  let language = initialLanguage();
  const textSource = new WeakMap();
  const attributeSource = new WeakMap();
  const valueSource = new WeakMap();

  const skipped = (element) => !element || !!element.closest("script,style,textarea,[data-i18n-skip],[data-language-toggle]");

  function applyText(node) {
    const current = node.nodeValue;
    if (!HANGUL.test(current) || skipped(node.parentElement)) return;
    const next = convert(current);
    if (next === current) return;
    textSource.set(node, { source: current, shown: next });
    node.nodeValue = next;
  }
  function applyAttribute(element, name) {
    const current = element.getAttribute(name);
    if (!current || !HANGUL.test(current) || element.closest("[data-i18n-skip],[data-language-toggle]")) return;
    const next = convert(current);
    if (next === current) return;
    const saved = attributeSource.get(element) || {};
    saved[name] = { source: current, shown: next };
    attributeSource.set(element, saved);
    element.setAttribute(name, next);
  }
  function walk(root, onText, onElement) {
    if (root.nodeType === Node.TEXT_NODE) { onText(root); return; }
    if (root.nodeType !== Node.ELEMENT_NODE) return;
    onElement(root);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    while (walker.nextNode()) {
      if (walker.currentNode.nodeType === Node.TEXT_NODE) onText(walker.currentNode);
      else onElement(walker.currentNode);
    }
  }
  const translateTree = (root) => walk(root, applyText, (element) => ATTRIBUTES.forEach((name) => applyAttribute(element, name)));
  // 번역 뒤에 앱이 새로 쓴 문구는 건드리지 않고, 번역기가 바꾼 문구만 원문으로 되돌린다.
  const restoreTree = (root) => walk(root, (node) => {
    const saved = textSource.get(node);
    if (saved && node.nodeValue === saved.shown) node.nodeValue = saved.source;
  }, (element) => {
    const saved = attributeSource.get(element);
    if (saved) Object.entries(saved).forEach(([name, item]) => {
      if (element.getAttribute(name) === item.shown) element.setAttribute(name, item.source);
    });
  });

  const observeOptions = { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRIBUTES };
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "characterData") applyText(record.target);
      else if (record.type === "attributes") applyAttribute(record.target, record.attributeName);
      else record.addedNodes.forEach(translateTree);
    }
  });

  function applyLanguage() {
    const root = document.documentElement;
    observer.disconnect();
    root.lang = language;
    if (language === "en") {
      translateTree(root);
      observer.observe(root, observeOptions);
    } else {
      restoreTree(root);
    }
    document.querySelectorAll("textarea").forEach((area) => {
      const source = valueSource.get(area);
      if (source !== undefined) area.value = language === "en" ? translate(source) : source;
    });
    document.querySelectorAll("[data-language-toggle]").forEach((button) => {
      button.textContent = language === "en" ? "한국어" : "EN";
      button.lang = language === "en" ? "ko" : "en";
      const label = language === "en" ? "한국어로 보기" : "View in English";
      button.setAttribute("aria-label", label);
      button.title = label;
    });
    root.classList.remove("i18n-pending");
  }

  function setLanguage(next) {
    language = next === "en" ? "en" : "ko";
    try { localStorage.setItem(STORAGE_KEY, language); } catch { /* 이번 화면에서만 적용 */ }
    applyLanguage();
  }

  // 캔버스(JPG 리포트·비교 카드)와 알림창
  const canvas = window.CanvasRenderingContext2D?.prototype;
  if (canvas) ["fillText", "strokeText", "measureText"].forEach((name) => {
    const original = canvas[name];
    canvas[name] = function (value, ...rest) {
      return original.call(this, language === "en" ? convert(value) : value, ...rest);
    };
  });
  ["alert", "confirm"].forEach((name) => {
    const original = window[name].bind(window);
    window[name] = (message) => original(language === "en" ? translate(message) : message);
  });

  window.poomsaeI18n = {
    get language() { return language; },
    setLanguage,
    missingTexts,
    text: (value) => (language === "en" ? translate(value) : value),
    // 화면에서 다시 읽어 쓰는 글은 번역 전 원문으로 돌려준다.
    sourceText(element) {
      if (!element) return "";
      return [...element.childNodes].map((node) => {
        if (node.nodeType !== Node.TEXT_NODE) return poomsaeI18nSource(node);
        const saved = textSource.get(node);
        return saved && node.nodeValue === saved.shown ? saved.source : node.nodeValue;
      }).join("");
    },
    setValue(area, value) {
      valueSource.set(area, value);
      area.value = language === "en" ? translate(value) : value;
    }
  };
  const poomsaeI18nSource = (node) => (node.nodeType === Node.ELEMENT_NODE ? window.poomsaeI18n.sourceText(node) : "");

  document.querySelectorAll("[data-language-toggle]").forEach((button) => {
    button.addEventListener("click", () => setLanguage(language === "en" ? "ko" : "en"));
  });
  applyLanguage();
}

if (typeof document !== "undefined") installUi();
