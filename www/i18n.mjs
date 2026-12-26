// 화면 언어 전환(한국어 원문 → 영어·스페인어).
//
// 원칙: 앱 내부 데이터·판정 로직·저장 기록은 항상 한국어 원문을 그대로 쓴다.
// 동작 이름("막기", "차기" 등)으로 동작 종류를 판정하는 코드가 많아서, 원본을 다른 언어로 바꾸면
// 분석 결과가 달라진다. 그래서 번역은 화면(DOM·캔버스·알림창)에 나가는 순간에만 한다.
//
// 번역문은 언어마다 파일 하나(i18n-en.mjs, i18n-es.mjs)에 둔다. 번역이 없는 문구는 한국어 그대로 보인다.
// 동작 이름은 모든 언어에서 로마자로 적는다(i18n-names.mjs).
// 언어 추가: 번역 파일을 만들고 아래 LANGUAGES와 index.html의 언어 선택 메뉴에 한 줄씩 넣는다.
// 누락 검사: npm run i18n:check
import { translateTechniqueName } from "./i18n-names.mjs";

// 고른 언어의 번역 파일만 내려받는다.
export const LANGUAGES = {
  en: () => import("./i18n-en.mjs"),
  es: () => import("./i18n-es.mjs")
};

const HANGUL = /[가-힣]/;
const STORAGE_KEY = "poomsae_ui_language";
// 한국어 폰에서는 toLocaleString()이 "2026. 12. 26. 오후 3:05:09"로 나온다. 다른 언어 화면에서는 숫자만 남긴다.
const KOREAN_DATE_TIME = /(\d{4})\. (\d{1,2})\. (\d{1,2})\. (오전|오후) (\d{1,2}):(\d{2})(:\d{2})?/g;
function plainDateTime(text) {
  return text.replace(KOREAN_DATE_TIME, (_, year, month, day, half, hour, minute, second = "") => {
    const hour24 = (Number(hour) % 12) + (half === "오후" ? 12 : 0);
    return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")} ${String(hour24).padStart(2, "0")}:${minute}${second}`;
  });
}
const ATTRIBUTES = ["aria-label", "title", "placeholder", "alt"];

// ── 번역기 ──
export function createTranslator(UI_TEXT) {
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
        leadingSlot: /^\{\d+\}/.test(key),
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
    const joined = lookupParts(text, depth);
    if (joined && !HANGUL.test(joined)) return joined;
    return matchPattern(text, depth, true, true) || joined;
  }

  function lookupParts(text, depth) {
    // "👍 잘 보는 것…"처럼 앞에 기호가 붙은 문구는 기호를 떼고 찾는다.
    const mark = text.match(/^[^\p{L}\p{N}\s([{"'‘“{]+\s*/u);
    if (mark && mark[0].length < text.length) {
      const rest = lookup(text.slice(mark[0].length), depth + 1);
      if (rest && !HANGUL.test(rest)) return mark[0] + rest;
    }
    return splitAndJoin(text, depth);
  }

  function matchPattern(text, depth, strict, allowWide = false) {
    if (depth > 5) return "";
    for (const pattern of PATTERNS) {
      if (pattern.probe && !text.includes(pattern.probe)) continue;
      // 고정 글자가 너무 적은 틀은 사용자 글(파일명 등)을 잘못 잡을 수 있어 느슨한 대조에는 쓰지 않는다.
      if (!strict && pattern.weight < 5) continue;
      const found = text.match(pattern.regex);
      if (!found) continue;
      // 앞 칸이 다른 문장이나 제목까지 삼키면("다음 연습: 발목" + "으로 맞췄어요") 어순이 섞인다.
      // 이런 대조는 다른 방법으로 번역하지 못했을 때만 쓴다.
      if (strict && !allowWide && pattern.leadingSlot && /\S[.!?:]\s/.test(`${found[1]} `)) continue;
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
    const dated = plainDateTime(text);
    if (dated !== text) return convert(dated, depth);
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

  function translate(value) {
    const text = String(value ?? "");
    // 줄바꿈이 있는 글(텍스트 리포트·알림창)은 줄 단위로 번역해 줄 모양을 지킨다.
    return /\n/.test(text.trim()) ? text.split("\n").map((line) => convert(line)).join("\n") : convert(text);
  }

  return { convert, translate, missingTexts: () => [...missing] };
}

// ── 화면 적용 ──
// 처음에는 기기 언어와 관계없이 항상 한국어로 시작하고, 직접 고른 언어만 다음에도 쓴다.
function initialLanguage() {
  let saved = "";
  try { saved = localStorage.getItem(STORAGE_KEY) || ""; } catch { /* 저장소를 못 쓰면 한국어로 시작한다 */ }
  return LANGUAGES[saved] ? saved : "ko";
}

function installUi() {
  let language = "ko";
  let translator = null; // 한국어일 때는 null
  const convert = (value) => translator.convert(value);
  const textSource = new WeakMap();
  const attributeSource = new WeakMap();
  const valueSource = new WeakMap();

  const skipped = (element) => !element || !!element.closest("script,style,textarea,[data-i18n-skip],[data-language-select]");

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
    if (!current || !HANGUL.test(current) || element.closest("[data-i18n-skip],[data-language-select]")) return;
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
    // 다른 외국어로 바꿀 때도 먼저 한국어 원문으로 되돌린 뒤 번역한다.
    restoreTree(root);
    if (translator) {
      translateTree(root);
      observer.observe(root, observeOptions);
    }
    document.querySelectorAll("textarea").forEach((area) => {
      const source = valueSource.get(area);
      if (source !== undefined) area.value = translator ? translator.translate(source) : source;
    });
    document.querySelectorAll("[data-language-select]").forEach((select) => { select.value = language; });
    root.classList.remove("i18n-pending");
  }

  let request = 0;
  async function setLanguage(next, { remember = true } = {}) {
    const current = ++request;
    let loaded = null;
    if (LANGUAGES[next]) {
      try {
        loaded = createTranslator((await LANGUAGES[next]()).UI_TEXT);
      } catch (error) {
        // 번역 파일을 받지 못하면 지금 보던 언어를 그대로 둔다.
        console.warn("번역 파일을 불러오지 못했습니다.", next, error);
        if (current === request) applyLanguage();
        return;
      }
    }
    if (current !== request) return; // 그사이 다른 언어를 고른 경우
    language = loaded ? next : "ko";
    translator = loaded;
    if (remember) {
      try { localStorage.setItem(STORAGE_KEY, language); } catch { /* 이번 화면에서만 적용 */ }
    }
    applyLanguage();
  }

  // 캔버스(JPG 리포트·비교 카드)와 알림창
  const canvas = window.CanvasRenderingContext2D?.prototype;
  if (canvas) ["fillText", "strokeText", "measureText"].forEach((name) => {
    const original = canvas[name];
    canvas[name] = function (value, ...rest) {
      return original.call(this, translator ? convert(value) : value, ...rest);
    };
  });
  ["alert", "confirm"].forEach((name) => {
    const original = window[name].bind(window);
    window[name] = (message) => original(translator ? translator.translate(message) : message);
  });

  window.poomsaeI18n = {
    get language() { return language; },
    get isTranslated() { return !!translator; },
    setLanguage,
    missingTexts: () => (translator ? translator.missingTexts() : []),
    text: (value) => (translator ? translator.translate(value) : value),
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
      area.value = translator ? translator.translate(value) : value;
    }
  };
  const poomsaeI18nSource = (node) => (node.nodeType === Node.ELEMENT_NODE ? window.poomsaeI18n.sourceText(node) : "");

  // 안내창처럼 나중에 생기는 메뉴도 동작하도록 문서에서 한 번에 받는다.
  document.addEventListener("change", (event) => {
    if (event.target.matches?.("[data-language-select]")) setLanguage(event.target.value);
  });
  new MutationObserver((records) => {
    for (const record of records) for (const node of record.addedNodes) {
      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      node.querySelectorAll("[data-language-select]").forEach((select) => { select.value = language; });
    }
  }).observe(document.body, { childList: true });
  setLanguage(initialLanguage(), { remember: false });
}

if (typeof document !== "undefined") installUi();
