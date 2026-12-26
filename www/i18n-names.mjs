// ── 동작 이름 ──
// 동작 이름은 뜻을 영어로 옮기지 않고 한국어 이름을 로마자로만 적는다(국어의 로마자 표기법 기준).
// 이름이 "서기 + 방향 + 기술"의 조합이라 낱말표로 만든다. 예: 왼앞굽이 아래막기 → Oen ap-gubi arae-makgi
const STANCES = {
  "큰나란히서기": "keun naranhi-seogi", "나란히서기": "naranhi-seogi", "모아서기": "moa-seogi", "앞꼬아서기": "ap-kkoa-seogi", "뒤꼬아서기": "dwi-kkoa-seogi", "곁다리서기": "gyeotdari-seogi",
  "학다리서기": "hakdari-seogi", "학다리": "hakdari-seogi", "외다리서기": "oedari-seogi", "오금서기": "ogeum-seogi", "주춤서기": "juchum-seogi", "앞굽이": "ap-gubi",
  "뒷굽이": "dwit-gubi", "앞서기": "ap-seogi", "범서기": "beom-seogi", "서기": "seogi"
};
const PARTS = {
  "얼굴": "eolgul", "몸통": "momtong", "아래": "arae", "목": "mok", "턱": "teok", "반대": "bandae",
  "바로": "baro", "거들어": "geodeureo", "두번": "dubeon", "두발당성": "dubal-dangseong", "거듭": "geodeup", "뛰어": "ttwieo",
  "바꾸어": "bakkueo", "공중": "gongjung", "360°": "360°", "뒤돌아": "dwidora", "두": "du", "비틀어": "biteureo",
  "헤쳐": "hecho", "엇걸어": "eotgeoreo", "젖혀": "jecheo", "세워": "sewo", "엎어": "eopeo", "눌러": "nulleo",
  "당겨": "danggyeo", "손날등": "sonnaldeung", "손날": "sonnal", "등주먹": "deungjumeok", "메주먹": "mejumeok", "밤주먹": "bamjumeok",
  "바탕손": "batangson", "아금손": "ageumson", "편손": "pyeonson", "제비품": "jebipum", "안팔목": "anpalmok", "팔꿈치": "palkkumchi",
  "무릎": "mureup", "주먹": "jumeok", "표적": "pyojeok", "돌려": "dollyeo", "올려": "ollyeo", "내려": "naeryeo",
  "바깥": "bakkat", "안": "an", "앞": "ap", "옆": "yeop", "치": "chi", "외산": "oesan",
  "금강": "geumgang", "가위": "gawi", "황소": "hwangso", "멍에": "meonge", "쳇다리": "chetdari", "태산": "taesan"
};
const BASES = {
  "막기": "makgi", "지르기": "jireugi", "찌르기": "jjireugi", "치기": "chigi", "차기": "chagi", "꺾기": "kkeokgi",
  "태산밀기": "taesan-milgi", "바위밀기": "bawi-milgi", "통밀기": "tong-milgi", "날개펴기": "nalgae-pyeogi", "끌어올리기": "kkeureo-olligi", "작은돌쩌귀": "jageun-doljjeogi",
  "큰돌쩌귀": "keun-doljjeogi", "겹손준비": "gyeopson-junbi", "보주먹준비": "bojumeok-junbi", "통밀기준비": "tongmilgi-junbi", "보주먹": "bojumeok", "두주먹허리준비": "du-jumeok heori-junbi",
  "두주먹허리": "du-jumeok heori", "잦은걸음": "jajeun-georeum"
};
// "막고", "차고"처럼 다음 기술로 이어지는 꼴
const LINKED = { "막고": "막기", "지르고": "지르기", "찌르고": "찌르기", "치고": "치기", "차고": "차기" };
const SIDES = { "왼": "oen", "오른": "oreun", "왼발": "oen-bal", "오른발": "oreun-bal", "왼손": "oen-son", "오른손": "oreun-son", "왼쪽": "oenjjok", "오른쪽": "oreunjjok" };
const VOCABULARY = [
  ...Object.keys(STANCES).map((word) => [word, "stance"]), ...Object.keys(PARTS).map((word) => [word, "part"]),
  ...Object.keys(BASES).map((word) => [word, "base"]), ...Object.keys(LINKED).map((word) => [word, "linked"]),
  ["(기합)", "kihap"], ["하고", "link"], ["이어", "link"], ["왼발", "side"], ["오른발", "side"], ["왼쪽", "side"], ["오른쪽", "side"], ["왼손", "side"], ["오른손", "side"], ["왼", "side"], ["오른", "side"]
].sort((a, b) => b[0].length - a[0].length);

function tokenize(text) {
  if (!text) return [];
  for (const [word, kind] of VOCABULARY) {
    if (!text.startsWith(word)) continue;
    const rest = tokenize(text.slice(word.length));
    if (rest) return [[word, kind], ...rest];
  }
  return null;
}

const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);

export function translateTechniqueName(name) {
  let text = String(name || "").replace(/\s+/g, "");
  if (text.length > 60) return "";
  // 괄호 안의 다른 이름(산틀막기·외산틀막기 등)은 같은 기술의 옛 이름이라 생략한다.
  text = text.replace(/\((?:[^()]*틀(?:막기|옆차기)|잦은발)\)/g, "");
  if (!text) return "";
  const tokens = tokenize(text);
  if (!tokens || !tokens.some(([, kind]) => kind === "stance" || kind === "base" || kind === "linked")) return "";
  // 이어지는 기술은 " + "로 나누고, 서기·방향·기술은 한국어 순서 그대로 적는다.
  const groups = [];
  let words = [];
  let parts = [];
  const close = () => { if (words.length) groups.push(capitalize(words.join(" "))); words = []; };
  for (const [word, kind] of tokens) {
    if (kind === "side") words.push(SIDES[word]);
    else if (kind === "part") parts.push(PARTS[word]);
    else if (kind === "stance") {
      if (parts.length) return "";
      words.push(STANCES[word]);
    } else if (kind === "kihap") {
      if (!groups.length || parts.length || words.length) return "";
      groups[groups.length - 1] += " (kihap)";
    } else if (kind === "base" || kind === "linked") {
      const last = parts.pop();
      const base = BASES[LINKED[word] || word];
      words.push(...parts, last ? `${last}-${base}` : base);
      parts = [];
      close();
    }
  }
  if (parts.length || /^(?:oen|oreun)/.test(words[words.length - 1] || "")) return "";
  close();
  return groups.join(" + ");
}
