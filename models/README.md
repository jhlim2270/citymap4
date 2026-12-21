# 바깥 3D 모델(GLB)

`tools/kit.html`에서 받은 제작 키트로 만든 `.glb` 파일을 이 폴더에 올립니다.

- 파일 이름은 키트 폴더 이름과 같게: 예) `pangyo-alphadom.glb`
- 단위 미터, 위쪽 +Y, 원점 = 평면도의 파란 +(바닥), -Z = 북쪽
- 올린 뒤 `manifest.json`에 `{"id":"pangyo-alphadom","file":"pangyo-alphadom.glb"}`를 추가하고 사이트를 다시 빌드하면,
  그 자리의 기존 덩어리 건물은 빠지고 GLB가 세워집니다. (필요하면 `rot`(도), `scale`, `y`(m)로 미세 조정)
