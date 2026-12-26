// 번역 누락 검사(모든 언어): npm run i18n:check
// 화면 코드의 한국어 문구 중 www/i18n-<언어>.mjs에 번역이 없는 것을 파일:줄과 함께 알려준다.
// 관리자 화면·판정용 낱말처럼 일부러 번역하지 않는 문구는 scripts/i18n-ignore.json에 있다.
// 일부러 한국어로 둘 새 문구가 생기면: npm run i18n:check -- --accept
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

const root = path.join(__dirname, "..");
const ignorePath = path.join(__dirname, "i18n-ignore.json");
const HANGUL = /[가-힣]/;
const files = ["www/index.html", "www/exercise-library.mjs", "www/action-model.mjs", "www/mp4-flatten.mjs"];

// 스크립트에서 문자열만 뽑는다(주석·정규식 제외, 템플릿의 ${...}는 {0}, {1}로 표시).
function readStrings(code, startLine) {
  const found = [];
  let index = 0;
  let line = startLine;
  let previous = "";
  const step = () => { if (code[index] === "\n") line += 1; index += 1; };
  function readTemplate() {
    const at = line;
    let text = "";
    let slot = 0;
    step();
    while (index < code.length && code[index] !== "`") {
      if (code[index] === "\\") { text += code[index + 1] === "n" ? "\n" : code[index + 1]; step(); step(); }
      else if (code[index] === "$" && code[index + 1] === "{") {
        text += `{${slot++}}`; step(); step(); scan(true);
      } else { text += code[index]; step(); }
    }
    step();
    found.push({ text, line: at });
  }
  function scan(insideTemplate) {
    let depth = 0;
    while (index < code.length) {
      const char = code[index];
      const next = code[index + 1];
      if (char === "/" && next === "/") { while (index < code.length && code[index] !== "\n") step(); continue; }
      if (char === "/" && next === "*") { while (index < code.length && !(code[index] === "*" && code[index + 1] === "/")) step(); step(); step(); continue; }
      if (char === "/" && (previous === "" || /[=(,:;!&|?{}[\n+]/.test(previous) || /\b(?:return|typeof|case)\s*$/.test(code.slice(Math.max(0, index - 10), index)))) {
        let inClass = false;
        step();
        while (index < code.length && (inClass || code[index] !== "/")) {
          if (code[index] === "\\") step();
          else if (code[index] === "[") inClass = true;
          else if (code[index] === "]") inClass = false;
          step();
        }
        step(); previous = "/"; continue;
      }
      if (char === '"' || char === "'") {
        const at = line;
        let text = "";
        step();
        while (index < code.length && code[index] !== char) {
          if (code[index] === "\\") { text += code[index + 1] === "n" ? "\n" : code[index + 1]; step(); step(); }
          else { text += code[index]; step(); }
        }
        step(); found.push({ text, line: at }); previous = '"'; continue;
      }
      if (char === "`") { readTemplate(); previous = "`"; continue; }
      if (char === "{") depth += 1;
      if (char === "}") { if (insideTemplate && depth === 0) { step(); return; } depth -= 1; }
      if (!/\s/.test(char)) previous = char;
      step();
    }
  }
  scan(false);
  return found;
}

const clean = (text) => text.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();

// HTML 조각이면 보이는 글과 접근성 문구만 남긴다.
function visiblePieces(text) {
  if (!/<[a-z/!]/i.test(text)) return text.split("\n").map(clean);
  const pieces = [];
  const body = text.replace(/<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1>/gi, " ");
  for (const match of body.matchAll(/(?:aria-label|title|placeholder|alt)="([^"]*)"/g)) pieces.push(clean(match[1]));
  body.replace(/<[^>]*>/g, "\u0000").split("\u0000").forEach((piece) => pieces.push(clean(piece)));
  return pieces;
}

function collect() {
  const items = new Map();
  const add = (text, file, line) => { if (HANGUL.test(text) && !items.has(text)) items.set(text, `${file}:${line}`); };
  for (const file of files) {
    const source = fs.readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n");
    if (!file.endsWith(".html")) {
      readStrings(source, 1).forEach(({ text, line }) => visiblePieces(text).forEach((piece) => add(piece, file, line)));
      continue;
    }
    const lineAt = (offset) => source.slice(0, offset).split("\n").length;
    for (const match of source.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
      const start = match.index + match[0].indexOf(">") + 1;
      readStrings(match[1], lineAt(start)).forEach(({ text, line }) => visiblePieces(text).forEach((piece) => add(piece, file, line)));
    }
    const body = source.slice(source.indexOf("<body"), source.indexOf('<script type="module"'))
      .replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[^\n]/g, " "));
    const offset = lineAt(source.indexOf("<body"));
    for (const match of body.matchAll(/>([^<>]+)</g)) add(clean(match[1]), file, offset + body.slice(0, match.index).split("\n").length - 1);
    for (const match of body.matchAll(/(?:aria-label|title|placeholder|alt)="([^"]*)"/g)) add(clean(match[1]), file, offset + body.slice(0, match.index).split("\n").length - 1);
  }
  return items;
}

(async () => {
  const load = (file) => import(pathToFileURL(path.join(root, file)).href);
  const { LANGUAGES, createTranslator } = await load("www/i18n.mjs");
  const slots = (text) => [...new Set(text.match(/\{\d+\}/g) || [])].sort().join();
  const texts = collect();
  const accept = process.argv.includes("--accept");
  const ignored = new Set(accept ? [] : JSON.parse(fs.readFileSync(ignorePath, "utf8")));
  const untranslatedInAll = new Map();
  let failed = false;
  for (const language of Object.keys(LANGUAGES)) {
    const { UI_TEXT } = await LANGUAGES[language]();
    const { translate } = createTranslator(UI_TEXT);
    const broken = Object.entries(UI_TEXT).filter(([source, target]) => slots(source) !== slots(target) || HANGUL.test(target));
    const missing = [...texts].filter(([text]) => !(text in UI_TEXT) && HANGUL.test(translate(text.replace(/\{\d+\}/g, "7"))));
    missing.forEach(([text]) => untranslatedInAll.set(text, (untranslatedInAll.get(text) || 0) + 1));
    if (accept) continue;
    const fresh = missing.filter(([text]) => !ignored.has(text));
    broken.forEach(([source]) => console.error(`[${language}] 자리표시({0} 등)가 원문과 다름: ${source}`));
    fresh.forEach(([text, where]) => console.error(`[${language}] 번역 없음 ${where}  ${text}`));
    console.log(`[${language}] 번역 ${Object.keys(UI_TEXT).length}건 · 누락 ${fresh.length}건 · 형식 오류 ${broken.length}건`);
    if (fresh.length || broken.length) failed = true;
  }
  if (accept) {
    // 모든 언어에 없는 문구만 '번역하지 않음'으로 저장한다. 한 언어에만 빠진 문구는 계속 누락으로 알린다.
    const list = [...untranslatedInAll].filter(([, count]) => count === Object.keys(LANGUAGES).length).map(([text]) => text);
    fs.writeFileSync(ignorePath, `${JSON.stringify(list, null, 1)}\n`);
    console.log(`번역하지 않을 문구 ${list.length}건을 저장했습니다.`);
  }
  if (failed) process.exit(1);
})();
