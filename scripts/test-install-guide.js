// 시작 시 설치 안내 팝업 테스트.
// 배포본 www/index.html에서 기기 감지 함수를 추출해 검증하고, 팝업 필수 요소가 있는지 확인한다.
const fs = require("fs");
const path = require("path");

const html = fs.readFileSync(path.join(__dirname, "..", "www", "index.html"), "utf8");
let failures = 0;
function check(name, cond) {
  console.log((cond ? "PASS" : "FAIL") + " " + name);
  if (!cond) failures += 1;
}

function extract(sig) {
  const s = html.indexOf(sig);
  if (s === -1) { console.error("함수를 찾지 못함:", sig); process.exit(1); }
  let d = 0, i = html.indexOf("{", s), e = -1;
  for (; i < html.length; i++) { if (html[i] === "{") d++; else if (html[i] === "}") { d--; if (d === 0) { e = i + 1; break; } } }
  return html.slice(s, e);
}

function detectWith(ua, platform = "", maxTouchPoints = 0) {
  Object.defineProperty(globalThis, "navigator", { value: { userAgent: ua, platform, maxTouchPoints }, configurable: true });
  return new Function(extract("function detectInstallDevice()") + "\nreturn detectInstallDevice;")()();
}

check("아이폰 감지", detectWith("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)") === "ios");
check("아이패드 데스크톱 UA 감지", detectWith("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "MacIntel", 5) === "ios");
check("안드로이드 감지", detectWith("Mozilla/5.0 (Linux; Android 14; SM-S918N)") === "android");
check("PC 감지", detectWith("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Win32", 0) === "pc");

check("다시 보지 않기 저장 키", html.includes("poomsae_install_guide_pref_v1"));
check("standalone 미표시 조건", html.includes("isStandaloneApp()") && html.includes("display-mode: standalone"));
check("도움말 다시 보기 버튼", html.includes('id="installGuideOpenBtn"') && html.includes("사용·설치 방법 다시 보기"));
check("PC·안드로이드·아이폰 단계", html.includes("주소창 오른쪽의") && html.includes("점 3개 메뉴") && html.includes("홈 화면에 추가"));
check("인터넷 필요 명시", html.includes("설치해도 분석할 때는 인터넷 연결이 필요해요"));
check("시작 시 자동 표시 연결", html.includes('safeInit("installGuide"'));
check("사용·설치 탭", html.includes('data-guide-tab="usage"') && html.includes('data-guide-tab="install"') && html.includes("selectGuideTab"));
check("사용 방법 4단계 한 줄", html.includes("품새 고르기") && html.includes("촬영하기") && html.includes("녹화는 최대 2분") && html.includes("분석 기다리기") && html.includes("결과 보기"));
check("촬영 팁·참고점수·판정 보류", html.includes("밝은 곳에서") && html.includes("전신이 화면에 들어오게") && html.includes("카메라는 고정") && html.includes("참고점수") && html.includes("판정 보류"));
check("도움말로 넘기기 버튼", html.includes("data-guide-help") && html.includes("자세한 사용법은 도움말에서 보기"));

if (failures) { console.error(failures + "건 실패"); process.exit(1); }
console.log("설치 안내 팝업 테스트 통과");
