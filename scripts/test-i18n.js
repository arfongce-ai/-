// 외국어 화면 번역 테스트: 동작 이름 조합, 조합 문구, 원본(한국어) 데이터 보존.
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const root = path.join(__dirname, "..");
let failures = 0;
function check(name, actual, expected) {
  const ok = actual === expected;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : `\n  기대: ${expected}\n  실제: ${actual}`}`);
  if (!ok) failures += 1;
}

(async () => {
  const { LANGUAGES, createTranslator } = await import(pathToFileURL(path.join(root, "www/i18n.mjs")).href);
  const { translate } = createTranslator((await LANGUAGES.en()).UI_TEXT);
  const spanish = createTranslator((await LANGUAGES.es()).UI_TEXT).translate;
  const html = fs.readFileSync(path.join(root, "www/index.html"), "utf8");

  check("기본 막기", translate("왼앞굽이 아래막기"), "Oen ap-gubi arae-makgi");
  check("차기 뒤 지르기", translate("오른발 앞차고 오른앞굽이 두번지르기"), "Oreun-bal ap-chagi + Oreun ap-gubi dubeon-jireugi");
  check("띄어쓰기가 달라도 같은 이름", translate("오른 앞굽이 오른 지르기"), translate("오른앞굽이 오른지르기"));
  check("기합은 해당 기술 뒤에 표시", translate("오른앞굽이 오른지르기(기합)"), "Oreun ap-gubi oreun jireugi (kihap)");
  check("번호가 붙은 동작", translate("3. 왼앞굽이 아래막기"), "3. Oen ap-gubi arae-makgi");
  check("값이 들어가는 문구", translate("영상 저장 완료"), "Video saved");
  check("값이 들어가는 문구(숫자)", translate("검출 2명"), "2 detected");
  check("진행률 문구", translate("9% · 동작 구간 분석 중... 1/19"), "9% · Analyzing movements... 1/19");
  check("보강운동 추천 이유", translate("2·4·6·12번 등 지르기 기술 끝 속도가 느려요"), "Nos. 2·4·6·12 and more: Punch: Your speed at the end is slow");
  check("빗금으로 이은 안내", !/[가-힣]/.test(translate("앞굽이: 앞굽이는 앞무릎 방향과 발끝 방향을 맞추고 뒷무릎이 과하게 굽지 않게 하세요. / 기합: 기합은 동작 끝과 동시에 짧게 내고 이후 자세가 흔들리지 않게 멈추세요.")), true);
  check("스페인어 문구", spanish("영상 저장 완료"), "Video guardado");
  check("스페인어 진행률", spanish("9% · 동작 구간 분석 중... 1/19"), "9% · Analizando movimientos... 1/19");
  check("동작 이름은 언어가 달라도 같은 로마자", spanish("왼앞굽이 아래막기"), translate("왼앞굽이 아래막기"));
  check("언어 선택 메뉴와 번역 파일 일치", [...html.matchAll(/<option value="([a-z]{2})" lang=/g)].map((match) => match[1]).filter((code) => code !== "ko" && !LANGUAGES[code]).join(), "");
  check("앞뒤 공백 유지", translate(" 촬영 "), " Record ");
  check("한국어가 없는 글은 그대로", translate("clip.mp4 · 0.6MB"), "clip.mp4 · 0.6MB");
  check("번역이 없는 글은 한국어 그대로", translate("우리아이 품새영상.mp4"), "우리아이 품새영상.mp4");

  // 디버깅에서 찾은 문제(2026-12-26)
  check("한국어 폰의 날짜(오전·오후)", translate("생성일: 2026. 12. 26. 오후 10:44:27"), "Created: 2026-12-26 22:44:27");
  check("자정·정오 날짜", translate("2026. 1. 6. 오전 12:04:29") + " / " + translate("2026. 1. 6. 오후 12:04:29"), "2026-01-06 00:04:29 / 2026-01-06 12:04:29");
  check("구간 수정 안내", translate("구간을 합쳤습니다. 2번 구간: 6.05~9.56초"), "Movements merged. No. 2: 6.05~9.56 sec");
  check("번호 없는 구간 안내", translate("수동 조정이 반영되었습니다. 준비 구간: 0.00~1.20초"), "Manual changes applied. Ready: 0.00~1.20 sec");
  check("촬영 버튼 켜짐·꺼짐", ["스켈레톤 ON", "스켈레톤 OFF", "궤적 ON", "궤적 OFF"].filter((text) => /[가-힣]/.test(translate(text)) || /[가-힣]/.test(spanish(text))).join(), "");
  check("비교 결과의 다음 연습 어순", spanish("다음 연습: 발목으로 맞췄어요. 다음에는 같은 위치에서 시작해 보세요."), "Próxima práctica: Alineado por Tobillos. La próxima vez, empieza desde el mismo lugar.");

  // 품새 데이터에 있는 모든 동작 이름이 영어로 바뀌는지(새 동작을 추가하면 낱말표도 같이 보완).
  const names = [...html.replace(/^\s*\/\/.*$/gm, "").matchAll(/"((?:왼|오른|주춤|모아|나란히)[^"|·:.]*(?:막기|지르기|찌르기|치기|꺾기|밀기|돌쩌귀)(?:\(기합\))?)"/g)].map((match) => match[1]);
  const untranslated = [...new Set(names)].filter((name) => /[가-힣]/.test(translate(name)));
  check(`품새 동작 이름 ${new Set(names).size}개 모두 변환`, untranslated.join(", "), "");
  check("원본 동작 이름은 한국어로 보존", html.includes('["m1_left_low_block", "왼 앞서기 아래막기", "block"'), true);
  check("시작 언어는 기기 언어와 관계없이 한국어", /navigator\.language/.test(fs.readFileSync(path.join(root, "www/i18n.mjs"), "utf8")) || /navigator\.language/.test(html), false);
  check("번역기가 본 앱보다 먼저 실행", html.indexOf('src="./i18n.mjs"') < html.indexOf('<script type="module">'), true);
  if (failures) { console.error(`\n${failures}건 실패`); process.exit(1); }
  console.log("\n외국어 화면 테스트 통과");
})();
