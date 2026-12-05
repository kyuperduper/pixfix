# XynxPix — AI 인물·사진 보정 스튜디오

Evoto 스타일의 AI 인물 사진 보정 웹앱(PWA). 얼굴 랜드마크를 로컬에서 검출해 **턱선·얼굴 폭·눈 크기·코 폭·입꼬리·이마·이중턱**을 GPU 메시 워프로 다듬고, **피부·눈·치아·주름·이중턱 그림자 마스크를 자동 생성**해 부위별 리터칭을 적용합니다. **사진 속 여러 사람을 각각 선택해 인물별로 보정**할 수 있고, 잡티는 자동 제거와 수동 스팟 힐링으로 지웁니다. 색감·톤은 WebGL2 셰이더로 실시간 처리하며, 사진은 서버로 전송되지 않습니다.

| 데스크톱 | 모바일 (390px) |
| --- | --- |
| ![desktop](screenshots/02-desktop-portrait-loaded.png) | ![mobile](screenshots/09-mobile-sheet.png) |

## 주요 기능

**AI 인물 보정 (MediaPipe Face Landmarker, 로컬 번들)**
- 사진 업로드 시 478개 얼굴 랜드마크(468 메시 + 10 홍채) 자동 검출, **최대 6명**
- **인물별 개별 보정**: 사진 속 각 얼굴을 번호 태그/인물 칩으로 구분하고, 캔버스 탭·상단 칩·패널/시트 인물 버튼으로 인물을 골라 얼굴형·피부·잡티·주름·이중턱 값을 따로 적용 (1명이면 자동 선택)
- 얼굴형(메시 워프): 턱선 V라인, 얼굴 폭·광대, 눈 크기, 코 폭, 입꼬리 미소, 이마 비율, **이중턱 정리**
- 자동 부위 마스크: 피부(눈·눈썹·입술 제외, 목 포함), 눈, 치아, 다크서클, **팔자주름·눈가/미간 주름·목주름·턱 밑 그림자**
- **잡티·스팟 제거**: 피부 마스크 안의 어두운/붉은 국소 이상치만 골라 주변 톤으로 보정하며 모공 질감은 유지
- **수동 스팟 힐링**: 지울 잡티를 사진에서 탭하면 주변 피부에서 가장 톤이 비슷한 패치를 골라 자연스럽게 메움 (스팟 리스트 저장 · Undo/Redo · 전체 지우기)
- **주름 완화**: 넓은 저주파와의 차이로 깊은 주름 선 그림자만 들어올리고 피부 질감은 남김
- **이중턱**: 턱 밑·목 상단을 위로 당기는 워프 + 턱 밑 그림자 완화
- 피부 매끈함은 **주파수 분리**(저주파 유지 + 고주파 감쇠) 방식이라 질감 유지 슬라이더로 모공을 살릴 수 있음
- 피부 톤 균일화, 홍조 완화, 다크서클 완화, 눈동자 밝기/선명도, 치아 미백
- 얼굴이 없는 풍경·사물 사진은 자동으로 인물 보정을 끄고 색감·톤만 적용하며 상단 배지로 안내

**색감·톤 (WebGL2)**
- 노출, 대비, 하이라이트, 섀도우, 색온도, 틴트, 채도, 선명도, 비네팅, 필름 그레인
- 프리셋 6종: 내추럴 인물, 스튜디오 클린, 웨딩 소프트, 필름 무드, 흑백 포트레이트, 원클릭 자동(사진 밝기·대비·클리핑·채도 분석)

**워크플로우**
- 다중 사진 업로드(드래그&드롭), 좌측(데스크톱)/하단(모바일) 필름스트립 전환
- 보정값 복사 → 다른 사진에 붙여넣기 → 전체 일괄 적용
- 비포/애프터 스플릿 슬라이더(드래그) + 캔버스를 길게 눌러 원본 보기
- 사진별 Undo/Redo (Ctrl+Z / Ctrl+Shift+Z), Electron·모바일 시트 동일
- 원본 해상도 JPG(품질 조절)/PNG 내보내기 (스팟 힐링·인물별 보정 포함)
- 오프라인 PWA: 앱 셸 + WASM + 모델을 서비스워커가 캐시, 설치 후 네트워크 없이 얼굴 인식까지 동작

## 실행

```bash
# 저장소 루트에서 (Node 20+)
node server.js            # http://127.0.0.1:4173/
# 또는
python3 -m http.server 4173 --directory web
```

`web/` 폴더가 사이트 루트입니다. 모든 경로가 상대 경로(`./`)라 GitHub Pages 하위 경로(`/web/`)에서도 그대로 동작합니다.

## 테스트

```bash
npm test                            # Node 단위 테스트 89개
python3 tests/e2e_retouch.py        # Playwright E2E 102검사 (데스크톱 + 모바일 + 1단계 기능 + 오프라인)
python3 tests/e2e_retouch.py --skip-offline   # 오프라인 검사 생략 (빠른 반복)
python3 tests/e2e_retouch.py --suite desktop,mobile   # 일부 스위트만 (CI 시간 제한)
python3 tests/e2e_retouch.py --suite stage1,offline
```

E2E는 실제 샘플 인물 사진으로 업로드 → 랜드마크 검출 → 슬라이더(메시 워프·피부) → 비포/애프터 드래그 →
프리셋 → 복사/붙여넣기/전체 적용 → 원본 해상도 JPG·PNG 다운로드 → 모바일 시트 조작 → 오프라인 재로드까지
검증하고 콘솔 에러 0을 확인합니다. 스크린샷은 `screenshots/`에 저장됩니다.

워크스페이스 기본 경로:

```bash
export PATH=/workspace/.toolchain/node-v22.23.5-linux-x64/bin:$PATH
export LD_LIBRARY_PATH=/workspace/.tools/libpath/usr/lib/x86_64-linux-gnu
CHROME=/workspace/.playwright/chromium-1255/chrome-linux64/chrome
```

## 구조

```
web/
  index.html            앱 셸 (데스크톱 패널 + 모바일 시트, 단일 컨트롤 DOM 재사용)
  manifest.json         PWA 매니페스트 (XynxPix)
  sw.js                 서비스워커: 앱 셸 + vendor 캐시 (xynxpix-v3)
  css/app.css           프로 다크 스튜디오 UI
  js/
    app.js              파이프라인·상태·이벤트·내보내기
    core/               순수 로직 (Node 단위 테스트 대상)
      adjustments.js    슬라이더 스키마, 클램프, 직렬화, 인물/전역 분리
      warp.js           랜드마크 → 변형 필드(이중턱 포함) → GPU 메시
      mask_shapes.js    마스크 폴리곤 기하(주름·목·인물 영역) + 래스터라이저
      face_state.js     인물별 보정 상태, 인물 선택/히트 테스트
      doc_state.js      Undo 스냅샷(인물별 값 + 스팟)
      heal.js           스팟 힐링 (도너 패치 선택·블렌딩)
      retouch.js        잡티/주름/그림자 보정 수식 (셰이더 미러, 단위 테스트)
      presets.js        프리셋 6종 + 원클릭 자동
      history.js        Undo/Redo 스택
      project.js        사진 목록, 복사/붙여넣기/전체 적용
    gl/
      shaders.js        메시 워프 / 가우시안 / 컴포지트 GLSL
      renderer.js       WebGL2 패스·FBO·텍스처
    face/
      detector.js       MediaPipe FaceLandmarker (로컬 WASM·모델, GPU→CPU 폴백)
      masks.js          마스크 캔버스 래스터 (피부/눈/치아/다크서클/주름/인물 인덱스)
    ui/controls.js      탭·슬라이더·프리셋 UI
  vendor/               로컬 번들 (아래 용량 참고)
  samples/              데모 사진
tests/
  unit/*.test.js        단위 테스트
  e2e_retouch.py        Playwright E2E
  fixtures/             실제 얼굴 랜드마크 픽스처
  assets/               테스트용 인물/풍경 사진
screenshots/            E2E 스크린샷
```

## 렌더링 파이프라인

1. **메시 워프** — 랜드마크로 가우시안 변형 필드(splat)를 만들고, 이미지보다 2% 큰 그리드 메시(72² 셀)의 정점을 CPU에서 변위시켜 FBO에 렌더. 테두리 링은 변위 0이라 캔버스 가장자리에 빈틈이 생기지 않음.
2. **저주파 블러** — 1/4 해상도 분리형 가우시안(9탭) 2패스.
3. **컴포지트** — 피부 주파수 분리, 홍조/다크서클, 눈 선명도·밝기, 치아 미백, 화이트밸런스·노출·대비·채도·선명도, 비네팅, 그레인, 비포/애프터 스플릿을 한 번에 처리.
4. **내보내기** — 같은 파이프라인을 원본 해상도(최대 6000px)로 다시 렌더 후 JPG/PNG 인코딩.

## 로컬 번들 용량

| 자산 | 크기 |
| --- | --- |
| `vendor/mediapipe/wasm/vision_wasm_internal.wasm` (SIMD) | 9.2 MB |
| `vendor/mediapipe/wasm/vision_wasm_nosimd_internal.wasm` (폴백) | 9.1 MB |
| `vendor/mediapipe/wasm/*.js` | 0.4 MB |
| `vendor/mediapipe/vision_bundle.mjs` | 0.14 MB |
| `vendor/models/face_landmarker.task` (float16) | 3.6 MB |
| **vendor 합계** | **23 MB** |
| 앱 코드(HTML/CSS/JS) | 0.16 MB |

CDN 요청은 0건입니다(테스트에서 외부 호스트 요청을 감시). 첫 로드 후 서비스워커가 vendor를 캐시하므로 이후에는 오프라인에서도 동작합니다.

## 알려진 제약

- WebGL2 필요(Chrome/Edge/Safari 15+/Firefox 최신). WebGL2가 없으면 안내 후 중단.
- 얼굴 검출은 GPU 델리게이트 우선, 실패 시 CPU로 자동 폴백(첫 검출 2~4초, 이후 캐시).
- HEIC는 브라우저가 디코딩할 수 있을 때만 열립니다.
- 보정값은 세션 메모리에만 유지됩니다(새로고침 시 초기화).

## 라이선스

앱 코드: MIT. 서드파티 고지는 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)를 참고하세요.
