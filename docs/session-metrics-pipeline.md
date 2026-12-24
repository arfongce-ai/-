# 자동 수집 → 집계 → 정확도 지표 파이프라인

2026-12-24 사용자 지시: 데이터 자동 수집을 반영해 신뢰도·정확도를 올린다.
단, 아래 안전 원칙은 Claude·GPT 합의(2026-12-24)를 따른다.

## 핵심 원칙

- **사용자 데이터만으로는 정확도(MAE)를 잴 수 없다.** 수집 데이터는 분포·편차·
  판정 보류율을 보여줄 뿐이고, 정확도는 **지도자 검수 골든셋**으로만 판단한다.
- **기준 자동 변경 금지.** 집계는 후보(candidate) 리포트만 만들고, 사람 승인 +
  합격 기준 통과 후에만 별도 절차로 반영한다. 버전 기록과 롤백 경로를 남긴다.
- **동의 시에만 수집.** 기본 꺼짐(`#cloudShareToggle`), 명시 동의(`on`)일 때만
  전송하고, 끄면 아직 보내지 않은 대기열을 비운다. 14세 미만은 보호자 동의.
- **최소 수집.** 영상·사진·이름·파일명·프레임별 좌표 시계열은 보내지 않는다.

## 1. 수집 (앱 → Firestore `session_metrics`)

분석이 끝날 때마다(캐시 재사용 제외) 동의한 경우에만 세션 1건을 보낸다.
스키마: `poomsae-session-metric-v1` (`www/index.html`의 `buildSessionMetric`).

| 필드 | 내용 |
|---|---|
| `poomsae`, `reference_coverage` | 품새 키, 기준 비교 수준(both/textbook_only/video_only/none) |
| `training_mode`, `expected_athletes` | exam/competition/other, 인원수 |
| `duration_bucket_s` | 영상 길이 10초 구간값 |
| `segment_count`, `hold_count`, `hold_rate` | 동작 수, 판정 보류 수·비율 |
| `detection_rate`, `analysis_confidence`, `score_100` | 감지율·신뢰도(소수 3자리), 점수(정수) |
| `capture` | 촬영 조건 구간값만: 방향, 화면비, 해상도 구간(sd/hd/fhd/uhd), 카메라 수, fps 구간 |
| `movements[]` (최대 80) | 동작별: 경계 시작/종료 비율, 상대시간(0.1초 단위), 감지율, 신뢰도, 판정 보류 여부, 주요 관절각 요약(5도 양자화: 편 팔, 앞다리 무릎, 팔꿈치/무릎/어깨/엉덩이 ROM) |

전송은 기존과 같은 로컬 대기열(`poomsae_cloud_session_metric_queue_v1`, 최대 40건)
→ Firestore 직접 쓰기다. 추가 서버·비용 없음(기존 무료 범위).

Firestore 규칙(`firebase/firestore.rules`):

- `session_metrics`: 익명 create만, 화이트리스트(`hasOnly`) + 타입·범위 검증,
  read는 관리자만, update 금지, **delete는 관리자만**(보관 기간 집행용).
- ⚠️ **배포 순서**: 규칙을 먼저 배포해야 한다. 규칙 배포 전에는 새 컬렉션 쓰기가
  거부되어 대기열에 쌓이다가(최대 40건) 규칙 배포 후 전송된다. 앱 배포와
  규칙 배포를 같은 작업으로 묶을 것.

## 2. 집계 (`scripts/aggregate-session-metrics.js`)

Firestore에서 `session_metrics`를 export한 JSON을 입력으로 받는다.

```bash
node scripts/aggregate-session-metrics.js export.json \
  --baseline baseline.json --golden golden.json --out out/
```

- 품새×동작별: 표본 수, 품질 게이트(감지율 ≥0.65, 신뢰도 ≥0.60) 통과 표본,
  경계 비율/상대시간/관절각의 중앙값·MAD·P10·P90, 판정 보류율,
  기준 대비 편차(`--baseline`의 `{"품새#동작": 비율}` 대비).
- **k<10 셀은 통계를 공개하지 않는다**(`suppressed: true`, 표본 수만 표시).
- 이상치는 MAD 기반 modified z-score로 **표시만 하고 삭제하지 않는다**.
- 골든셋(`--golden`: 지도자 검수 경계 비율 vs 앱 예측 비율)이 있으면
  전체·동작별 MAE와 후보 적용 시 MAE를 계산한다.
- 콘솔 요약 표가 관리자 확인 화면을 대신한다. `--out` 지정 시
  `aggregate.json` + `candidate-report.md`를 만든다.

## 3. 기준 반영 안전장치 (후보 + 승인)

- 후보는 기준 대비 편차 ≥0.01인 셀에서만, `auto_apply: false`,
  `status: candidate_requires_human_approval` 상태로 생성된다.
  이 파이프라인은 `app_config/boundary_bias` 등 어떤 기준값도 쓰지 않는다.
- 합격 기준(전부 통과해야 승인 단계로 이동):
  1. 품질 게이트 통과 표본 ≥200
  2. 골든셋 MAE가 후보 적용 시 개선될 것 (골든셋 없으면 무조건 불합격)
  3. 동작별 MAE 악화 ≤0.005 (경계 비율)
  4. 판정 보류율 증가 ≤0.02 (2%p) — 반영 후 재집계에서 다시 확인
- 승인 절차: 후보 리포트 확인 → 지도자/관리자 승인 → 기준값 반영 시
  **버전(날짜·후보 ID)과 이전 값을 기록** → 문제 시 이전 버전으로 롤백.
  기존 `boundary_bias` 자동 게시(관리자 기기, ±1.5초 상한)는 이 절차와
  별개이며, 이 파이프라인이 그 값을 바꾸지 않는다.

## 4. 보관·삭제

- 원시 세션 기록: **90일 보관 후 삭제**가 원칙이다. 삭제는 관리자 계정으로
  Firestore 콘솔/스크립트에서 수행한다(규칙이 관리자 delete만 허용).
  자동 삭제 스케줄러는 두지 않았다(비용·복잡도) — 월 1회 수동 점검으로 집행하고,
  집행 여부를 후보 리포트와 함께 기록한다.
- 집계 결과(셀 통계)는 개인을 특정할 수 없는 형태(k≥10)만 남긴다.
- 이미 보낸 익명 기록은 이름이 없어 개인별로 찾아 지울 수 없다(앱 안내 문구와 동일).
  기기 내 기록·대기열은 앱의 "기록 지우기"와 동의 끄기로 지워진다.

## 5. 테스트

```bash
npm run test:session-metrics
```

집계 통계·k 비공개·품질 게이트·골든셋 MAE·합격 기준·후보 상태와,
앱 페이로드/규칙 화이트리스트에 파일명·이름·좌표가 없는지를 검증한다.
