# 천하제일 현자대전 비전투 장면과 원화

## 장면 순서

홈페이지의 **서막 감상**에서 산문, 소림, 화산파, 사천당가, 일출을 장면마다 4초씩 보여 준다. 일시 정지와 건너뛰기를 제공한다. 다른 탭으로 이동하면 일시 정지하고, 경기 입장에는 재생을 요구하지 않는다. 문파 버튼은 해당 무공 도감을 연다.

| 단계 | 화면 | 기준 |
| --- | --- | --- |
| 서막 | 달밤의 화산파 현자, 참가 QR, 등록과 문파 선택 | 기존 참가 상태와 카운트다운 |
| 제일장 | 세 문파의 현자와 출전 인원, 개인별 무공 선택 | 현재 문파, 선택 진행도, 남은 시간 |
| 제이장 | 산문을 배경으로 시작 구역 지도 표시 | 구역별 혼잡도와 선택 상태 |
| 종막 | 일출, 승리 대사와 기록, 무승부, 개별 로비 복귀 | 경기 결과와 기존 재생 상태 |

## 최종 판정 원화

우승자의 문파는 `result.sect`, 최다 킬과 최다 딜의 문파는 각각 `result.topKills.sect`와 `result.topDamage.sect`에서 읽는다. 서버가 순위를 확정할 때 해당 참가자의 문파를 함께 기록하므로 탈락자나 동명이인도 구별한다. 새로고침한 휴대폰에서도 마지막 전투 화면이나 현재 참가자 명단을 복원할 필요가 없다.

무승부에서는 우승자 원화를 생략하고 기록을 세운 사람만 표시한다. 문파 정보가 없는 이전 경기에서는 기존 텍스트를 유지한다. 한 명이 여러 부문을 수상하면 각 부문에 같은 문파가 표시된다.

최종 결과는 경기 종료 때만 바뀌므로 기존 결과 JSON에 포함한다. 문파 필드 세 개는 모두 소림일 때 한 건당 최대 51바이트, 150명에게 한 번씩 전달하면 7,650바이트가 추가된다. 전투 중 매 프레임 보내는 데이터는 그대로다.

## 원화 출처

사용자가 이 작업에 제공한 세 장의 투명 PNG를 그대로 Unity 리소스에 보관했다. 웹에서는 동일 원화를 투명 WebP로 변환해 사용한다. 전투 중 캐릭터와 동작은 기존 게임의 리소스를 사용한다.

| 인물 | 원본 | 웹 |
| --- | --- | --- |
| 화산파 | [백발 검객](../Assets/Resources/CinemaHwasan.png.bytes) | [WebP](../Server/public/UI_CinemaHwasan.webp) |
| 소림 | [권사](../Assets/Resources/CinemaShaolin.png.bytes) | [WebP](../Server/public/UI_CinemaShaolin.webp) |
| 사천당가 | [부채 든 현자](../Assets/Resources/CinemaTang.png.bytes) | [WebP](../Server/public/UI_CinemaTang.webp) |

신수현 님이 통합한 UI 리소스와 검수 변경(`ba9f25b`, `687ce85`)을 기준으로 했다. [원본 로고](../Server/public/UI_C01_Logo_Original_2x.webp)와 한지, 붉은 족자(S01), 문파 문양과 붓질(S03·S05), 입력란(L03), 결과 산수와 메달(R03·R04)을 다시 쓴다. 문파는 전신 원화로 구분하고, 달밤과 산문은 장면을 전환할 때 쓴다.

사용자 승인에 따라 내장 ImageGen으로 아래 장면용 그림을 1672×941로 제작했다. 홈페이지 전용 두 장면은 서막을 열 때 불러온다. 기존 혜안궁서체와 [폰트 라이선스](../Server/public/HyeanGungseo-OFL.txt)를 유지했다.

| 장면 | 웹 | Unity |
| --- | --- | --- |
| 산문 | [홍등](../Server/public/UI_CinemaGate.webp) | [JPEG](../Assets/Resources/CinemaGate.jpg.bytes) |
| 소림 | [가을 산사](Fist.webp) | 홈페이지 전용 |
| 화산파 | [달밤](../Server/public/UI_CinemaMoon.webp) | [JPEG](../Assets/Resources/CinemaMoon.jpg.bytes) |
| 사천당가 | [빗속의 대숲](Fan.webp) | 홈페이지 전용 |
| 일출 | [결말](../Server/public/UI_CinemaDawn.webp) | [JPEG](../Assets/Resources/CinemaDawn.jpg.bytes) |

웹 파일은 Unity 원본에서 WebP 품질 80으로 만든다. 세로 휴대폰은 화면에 보이는 부분만 자른 `UI_Cinema이름_Portrait.webp`를 받는다. 산문과 일출은 폭 640에 왼쪽 516부터, 달밤은 폭 928에 왼쪽 573부터 자른다. 왼쪽 위치는 (1672 - 자른 폭) × CSS 배치 비율(달밤은 첫 화면의 77%)이므로 배치를 바꾸면 함께 다시 자른다. 원본 그림을 교체할 때는 가로와 세로 파일을 모두 바꾼다.

## 이미지 생성 프롬프트

달밤은 구도를 먼저 잡은 뒤 사용자 원화로 주인공을 교체했다. 소림과 사천당가는 해당 문파 원화와 완성된 달밤 그림을 차례로 참조했다.

<details><summary>산문</summary>

Use case: stylized-concept. Paint a gorgeous cinematic full-bleed 16:9 wide environment key art for the second chapter of an original Korean martial arts epic. The viewer stands just inside a monumental ancient wooden temple gateway at night, looking down the path to a martial arts gathering at a tiny atmospheric tiled Korean mountain palace across the valley, at x=50%, y=38%. Huge dark vermilion wood columns and massive curved black tiled eaves frame both extreme sides of the scene. Strings of round vermilion paper lanterns hang from eaves on the far left and far right like warm beacons. Their orange reflections glitter on a rain wet stone path leading through blue-green mist. Tiered mountains, luminous fog, tiny distant lights. Mostly empty dark blue-green central negative space in the lower half and quiet sky. A few tiny slashes of red autumn leaves pass across the foreground. Painterly art-house wuxia film poster, strong shapes, richly textured mineral pigment and loose dry East Asian calligraphic ink brushwork, patches of bare paper and refined woodblock print grain, limited palette of midnight ink, dusky teal, ochre gold and cinnabar red. Elegant, exquisitely painted, atmospheric. No people. No text, no typography, no markings, no seal, no borders, no logo, no UI, no 3D, no CGI, no photorealism.

</details>

<details><summary>달밤 구도</summary>

Use case: stylized-concept. Create a spectacular 16:9 landscape full-bleed key art painting without any text for the title of a premium original Korean martial arts game. A night of decision in the world of murim. On the RIGHT, at x=72%, a solitary adult wandering Korean swordsman is seen from the back in three-quarter profile, black flowing traditional robes with beautifully inked highlights, black topknot, one long vivid vermilion-red scarf streaming rightwards in the wind, single straight sword pointing down, standing on a rocky promontory overlooking a sea of clouds. Medium-distant, sword hero takes up 38% of total picture HEIGHT. A huge luminous pale honey full moon, textured with the grain of rice paper, behind his upper body, centered at x=73%, y=36%, sets his silhouette off beautifully. A few small brushstroke swallows crossing the moon. Glowing mist waterfalls and layered, imposing peaks of blue and black ink, tiny distant tiled pavilion, windswept pines. On the LEFT 47% of the picture retain a very dark, deep blue-black and quiet area of low contrast muted mountains and sky as natural negative space for type to be added later. Flecks of cinnabar leaves moving diagonally in foreground near the very edge. A striking art-house wuxia film poster, strong precise silhouette against the light, richly textured mineral pigment and broad dry East Asian calligraphic ink brushwork, refined screen print grain, limited palette of midnight, luminous dusky teal, ochre gold and red. Elegant, painterly, evocative and atmospheric. No text, no typography, no markings, no seal, no borders, no logo, no UI, no 3D, no CGI, no photorealism.

</details>

<details><summary>화산파 검객 적용</summary>

Use case: precise-object-edit. Image 1 is the FINAL landscape painting to edit. Image 2 is the exact character design to use for the replacement. Make a single change to image 1: replace the black-robed young hero entirely with the exact old white-haired Korean martial sage character in image 2. Keep the landscape, camera, light, ink and gold paint texture, huge luminous moon behind the head, aspect ratio 16:9 and layout of image 1. Preserve the whole dark quiet left half as clean negative space. The elder should be at exactly the same location and about the same size as hero in image 1 (center x=78%, from y=23% to 81%). Both feet planted on the cliff looking back over his shoulder in serene left-facing, three-quarter profile with closed eyes, showing his recognisable elderly face. Preserve character identity from image 2: full flowing silver-white hair with pale lavender shading in a high ponytail tied by long brilliant red ribbons whipping toward the right, thick white drooping eyebrows, full white moustache and long white beard bound with a red band at the chin, coral pink-red open long outer robe with wide windblown hem, inner white martial arts robe and white baggy trousers, red sash, gray boots, small red plum blossom insignia on chest. One silver straight sword held loosely in one hand pointing downwards. Confident and venerable, alone. Render this exact character in the rich ink and gouache style of image 1 so he harmonizes with the environment, deep warm shadows and vibrant crimson highlights, fantastic rim light from the moon. No other people, NO black hair, NO black robe, NO large scarf. No text, borders, logos, stamps or UI.

</details>

<details><summary>소림</summary>

Use case: stylized-concept. Use Image 1 as the EXACT character design, and image 2 as a reference for painting style ONLY. This is a different shot for the same film. Make a spectacular new 16:9 cinematic, widescreen, edge to edge ink-and-gouache illustration. The only character is the powerful elderly Korean Shaolin monk from image 1: bald, white eyebrows and little white tufts of hair by the ears, white short moustache and beard, golden hoop earrings, orange monk robe draped over one strong shoulder, warm white tunic, lavender gray arm wraps, charcoal sash, russet trousers. Keep his exact likeness. Dramatic low angle medium close-up portrait in a powerful grounded martial stance. His giant clenched wrapped fist is dramatically foreshortened toward the viewer at the height of a strike, calm closed eyes and blazing resolve. Show him centered just a little right of center (his face at 60% horizontally and 34% vertically; fist at x=43% and y=48%). His muscular upper body occupies two-thirds of picture height. A few autumn ginkgo leaves and small pebbles lift in the gust around his fist. Behind him, sweeping tiled temple roofs, golden autumn trees and sharp misty mountains at dusk. Slanting sun, glowing amber light comes through. Burnt orange and honey-gold highlights on deep inky midnight teal shadows. Low foreground is very dark. Majestic and painterly, expressive calligraphic brush strokes and rich mineral pigments, textured rice paper as in reference 2. No text or marks or graphic elements of any kind. No other people, no weapons, no sword, no moon, no red headband, no ponytail, no UI or border.

</details>

<details><summary>사천당가</summary>

Use case: stylized-concept. Use Image 1 as the EXACT character design, and image 2 as a reference for painting style ONLY. This is a different shot for the same film. Make a spectacular new 16:9 cinematic, widescreen, edge to edge ink-and-gouache illustration. The only character is the elegant mysterious older Korean male sage of the Tang clan shown in image 1, long straight black hair with wide silver streaks at temples and a small topknot pinned with a green hair pin, long black straight beard and curled drooping moustache and a narrow face. Closed eyes. Exactly the same luxurious deep jade-green robes with fine lime gold trim and voluminous sleeves, opening his green folding fan across his chest. Beautiful, dramatic waist up cinematic portrait in three-quarter view, the sage faces slightly right, the view tight with his hair and robe flowing off-frame in a gust. Center the character slightly left of center with his face at x=42%, y=36%, the exquisitely painted splayed green folding fan at x=55%, y=60%. A misty ancient bamboo forest in heavy rain at night surrounds him. A few brilliant green bamboo leaves and droplets whirl from the fan. Pale turquoise moonlight accenting edges of the robes and hair and shining through the thicket from behind. Elegant, ethereal, poised before he strikes. Rich mineral pigment and calligraphic dry brushwork on textured rice paper, deep midnight teal shadows, cool green and pale gold highlights. No text, lettering, seals, graphic elements, borders, UI or watermark. No other people, no sword, no red scarf, no moon in frame.

</details>

<details><summary>일출</summary>

Use case: stylized-concept. A panoramic cinematic 16:9 painting, the poetic last shot of an original Korean martial arts epic at first sunrise. A vast glowing sea of clouds rolling through mountain peaks, spreading all the way to the distant horizon. A single sword with a small vermilion ribbon on the hilt, blade driven straight down into the rock on the extreme RIGHT edge of a cliff, at x=87% of the image. The red silk flutters in the wind. Above it a crane flies in the gilded sky. Gnarled pine tree silhouettes and layered jagged mountain peaks in charcoal dark blue ink on BOTH extreme sides frame the view. Pale sun in the upper third, in the distance, warm golden beams burst into the valley. Keep the central 55% simple and very open with layers of luminous mist and golden sky for overlaid type later. Art-house wuxia film poster, strong silhouettes against the light, beautifully textured mineral pigment, loose East Asian calligraphic brushwork and gold-leaf flecks on silk, refined rice paper grain, rich yet limited palette of near black, deep midnight teal, amber, radiant honey-gold, cinnabar red. Powerful, ethereal. No human figures, no text, no typography, no markings, no seal, no borders, no logo, no UI, no 3D, no CGI, no photorealism.

</details>
