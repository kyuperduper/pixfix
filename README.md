# XynxPix — AI 인물·사진 보정 스튜디오

Evoto 스타일의 AI 인물 사진 보정 웹앱(PWA). 얼굴 랜드마크를 로컬에서 검출해 **턱선·얼굴 폭·눈 크기·코 폭·입꼬리·이마**를 GPU 메시 워프로 다듬고, **피부·눈·치아 마스크를 자동 생성**해 부위별 리터칭을 적용합니다. 색감·톤은 WebGL2 셰이더로 실시간 처리하며, 사진은 서버로 전송되지 않습니다.

| 데스크톱 | 모바일 (390px) |
| --- | --- |
| ![desktop](screenshots/02-desktop-portrait-loaded.png) | ![mobile](screenshots/09-mobile-sheet.png) |

## 주요 기능

**AI 인물 보정 (MediaPipe Face Landmarker, 로컬 번들)**
- 사진 업로드 시 478개 얼굴 랜드마크(468 메시 + 10 홍채) 자동 검출, 최대 4명 · 그룹 사진은 마스크/워프 합산
- 얼굴형(메시 워프): 턱선 V라인, 얼굴 폭·광대, 눈 크기, 코 폭, 입꼬리 미소, 이마 비율
- 자동 부위 마스크: 피부(눈·눈썹·입술 제외), 눈, 치아, 다크서클 영역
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
- 원본 해상도 JPG(품질 조절)/PNG 내보내기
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
npm test                            # Node 단위 테스트 54개
python3 tests/e2e_retouch.py        # Playwright E2E (데스크톱 1280×800 + 모바일 390×844 + 오프라인)
python3 tests/e2e_retouch.py --skip-offline   # 오프라인 검사 생략 (빠른 반복)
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
  sw.js                 서비스워커: 앱 셸 + vendor 캐시 (xynxpix-v1)
  css/app.css           프로 다크 스튜디오 UI
  js/
    app.js              파이프라인·상태·이벤트·내보내기
    core/               순수 로직 (Node 단위 테스트 대상)
      adjustments.js    슬라이더 스키마, 클램프, 직렬화
      warp.js           랜드마크 → 변형 필드 → GPU 메시
      mask_shapes.js    마스크 폴리곤 기하 + 래스터라이저
      presets.js        프리셋 6종 + 원클릭 자동
      history.js        Undo/Redo 스택
      project.js        사진 목록, 복사/붙여넣기/전체 적용
    gl/
      shaders.js        메시 워프 / 가우시안 / 컴포지트 GLSL
      renderer.js       WebGL2 패스·FBO·텍스처
    face/
      detector.js       MediaPipe FaceLandmarker (로컬 WASM·모델, GPU→CPU 폴백)
      masks.js          마스크 캔버스 래스터 (피부/눈/치아/다크서클)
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
