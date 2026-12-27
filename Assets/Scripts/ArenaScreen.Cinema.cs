using UnityEngine;

namespace Hyunja
{
    // The server owns the sequence and every deadline. A local clock is only
    // used for the page turns, the scroll entrance and the fireflies.
    public sealed partial class ArenaScreen
    {
        static readonly Color Ivory = new Color32(255, 242, 210, 255);
        const TextAnchor Center = TextAnchor.MiddleCenter;
        const TextAnchor Right = TextAnchor.MiddleRight;
        string chapter;
        float chapterStart;

        void DrawChapter(string phase)
        {
            if (chapter != phase)
            {
                chapter = phase;
                chapterStart = Time.unscaledTime;
            }
            float age = Time.unscaledTime - chapterStart;
            bool ended = phase == "finished";
            bool preparing = phase == "selection" || phase == "zone";
            var scene = ended ? dawn : preparing ? gate : moon;
            GUI.DrawTexture(new Rect(-80, 0, 1600, 900), scene, ScaleMode.ScaleAndCrop);
            if (preparing) Box(-80, 0, 1600, 900, new Color32(8, 22, 28, 90));
            if (!ended)
            {
                for (int i = 0; i < 22; i++)
                {
                    float t = Time.unscaledTime * (5 + i % 5);
                    float x = i * 293 % 1520 - 40 + Mathf.Sin(t * .045f + i) * 26;
                    float y = 870 - Mathf.Repeat(193 * i + t, 840);
                    float glow = Mathf.Sin((y - 30) / 840 * Mathf.PI);
                    Disc(new Vector2(x, y), 1 + i % 3 * .6f, new Color(1, .8f, .44f, glow * .7f));
                }
            }

            if (ended) DrawResult(age);
            else if (preparing)
            {
                bool picking = phase == "selection";
                Label(10, 28, 700, picking ? "제일장   무공 선택" : "제이장   시작 구역 선택", 33, Ivory);
                if (!string.IsNullOrEmpty(state.roomNumber))
                    Label(980, 28, 450, $"방 번호   {state.roomNumber}", 28, Ivory, Right);
                if (picking) DrawSelection(age);
                else DrawZones();
            }
            else DrawLobby(phase, age);

            if (age < .42f)
                Box(-80, 0, 1600, 900, new Color(.03f, .07f, .1f, Mathf.SmoothStep(.58f, 0, age / .42f)));
        }

        void DrawCode(float x, float y, float size)
        {
            GUI.DrawTexture(new Rect(x, y, size, size), qr, ScaleMode.ScaleToFit);
        }

        void DrawLobby(string phase, float age)
        {
            bool standby = phase == "connecting" || state.standby;
            bool counting = phase == "countdown";
            float lift = counting ? 0 : Mathf.SmoothStep(18, 0, age / .85f);
            GUI.DrawTexture(new Rect(-36, 10, 702, 880), titleScroll);
            GUI.DrawTexture(new Rect(34, 65 + lift, 564, 245), logo, ScaleMode.ScaleToFit);
            if (standby)
            {
                Label(18, 397, 594, phase == "connecting" ? "서버에 연결하는 중" : "경기 개설 대기 중", 36, Vermilion, Center);
                Label(18, 480, 594, phase == "connecting" ? "개발 PC에서 전투 서버를 실행하세요." : state.notice, 19, Ink, Center);
                return;
            }

            bool internet = room.url.StartsWith("https://", System.StringComparison.Ordinal);
            DrawCode(34, 329, 220);
            Label(274, 313, 322, counting ? "서막   문파 선택 마감" : "서막   참가 대기실", 25, Vermilion);
            if (counting)
            {
                Label(274, 367, 300, $"{state.remaining}초", 62, Ink);
                Label(274, 466, 330, "신규 참가가 마감됐습니다.", 20, Jade);
                Label(274, 503, 330, "문파와 외형을 확인하세요.", 20, Ink);
            }
            else
            {
                if (!string.IsNullOrEmpty(state.roomNumber))
                    Label(274, 360, 336, $"방 번호  {state.roomNumber}", 25, Jade);
                string contact = internet ? "휴대폰으로 QR을 스캔하세요." : state.canJoin ? "이 PC에서 참가하기" : "이 PC에서 관전하기";
                Label(274, 409, 338, contact, 20, Ink);
                Label(274, 449, 338, state.canJoin ? "닉네임을 쓰면 참가가 확정됩니다." : "정원이 차서 관전으로 입장합니다.", 19, Ink);
                if (state.canJoin) Label(274, 490, 338, "문파와 외형을 선택하세요.", 19, Ink);
            }
            string hint = counting ? "0초에 문파와 외형이 확정됩니다." :
                !string.IsNullOrEmpty(state.notice) ? state.notice :
                state.bots > 0 ? "새 참가자가 봇 자리를 대신합니다." :
                state.count < state.required ? $"{state.required}명 이상 모이면 시작할 수 있습니다." :
                "모두 모이면 진행자가 게임을 시작합니다.";
            Label(17, 555, 596, hint, 19, Jade, Center);
            DrawRoster(age);
        }

        void DrawRoster(float age)
        {
            // Two columns leave room for a 12-character nickname and the offline marker.
            const int pageSize = 14;
            int pages = Mathf.Max(1, (state.roster.Length + pageSize - 1) / pageSize);
            int page = Mathf.FloorToInt(age / 3) % pages;
            GUI.DrawTexture(new Rect(23, 600, 584, 232), lobbyPaper);
            Label(38, 606, 280, $"참가 확정  {state.count}명", 20, Vermilion);
            Label(273, 606, 320, $"입력 중 {state.entering}명   관전 {state.spectators}명", 17, Ink, Right);
            if (state.roster.Length == 0)
                Label(38, 688, 554, state.bots > 0 ? "봇 준비 완료" : "첫 참가자를 기다립니다.", 21, Ink, Center);
            for (int i = 0; i < pageSize && page * pageSize + i < state.roster.Length; i++)
            {
                var member = state.roster[page * pageSize + i];
                int x = 38 + i % 2 * 282;
                int y = 638 + i / 2 * 23;
                Label(x, y, 273, member.nickname + (member.online ? "" : " · 자동"), 16,
                    member.online ? Ink : Vermilion);
            }
            if (pages > 1) Label(38, 801, 270, $"참가자 명단   {page + 1} / {pages}", 15, Jade);
            if (state.bots > 0) Label(318, 801, 272, $"봇 {state.bots}명 포함", 15, Jade, Right);
        }

        void DrawSelection(float age)
        {
            int shaolin = 0, hwasan = 0, tang = 0;
            foreach (var fighter in state.players)
            {
                if (fighter.augment == "shaolin") shaolin++;
                if (fighter.augment == "hwasan") hwasan++;
                if (fighter.augment == "tang") tang++;
            }
            DrawSchool(205, hwasanArt, plumSeal, "화산파", hwasan, age);
            DrawSchool(580, shaolinArt, lotusSeal, "소림", shaolin, age - .12f);
            DrawSchool(955, tangArt, leafSeal, "사천당가", tang, age - .24f);
            GUI.DrawTexture(new Rect(32, 675, 1096, 163), scroll);
            Label(70, 703, 1020, "휴대폰에서 증강 다섯 장과 필살기 한 장을 고르세요.", 25, Ink, Center);
            Label(70, 758, 1020, $"선택 완료  {state.picked} / {state.selecting}명", 26, Jade, Center);
            DrawObserverInvite(1150, 124, false);
        }

        void DrawSchool(float x, Texture2D artwork, Texture2D emblem, string name, int count, float age)
        {
            GUI.color = new Color(1, 1, 1, Mathf.SmoothStep(0, 1, age / .5f));
            GUI.DrawTexture(new Rect(x - 173, 124, 346, 530), titleScroll);
            GUI.DrawTexture(new Rect(x - 148, 161, 296, 353), artwork, ScaleMode.ScaleToFit);
            GUI.DrawTexture(new Rect(x - 112, 548, 48, 48), emblem, ScaleMode.ScaleToFit);
            Label(x - 51, 550, 115, name, 26, Ink);
            Label(x + 57, 552, 77, $"{count}명", 22, Jade, Right);
            GUI.color = Color.white;
        }

        void DrawObserverInvite(float x, float y, bool zone)
        {
            GUI.DrawTexture(new Rect(x, y, 302, 714), invitePaper);
            Label(x, y + 35, 302, "남은 시간", 24, Ink, Center);
            Label(x, y + 88, 302, $"{state.remaining}초", 55, Vermilion, Center);
            DrawCode(x + 28, y + 202, 246);
            Label(x, y + 476, 302, "관전 QR", 24, Jade, Center);
            Label(x, y + 527, 302, $"관전 {state.spectators}명", 20, Ink, Center);
            if (zone)
            {
                Label(x, y + 602, 302, "먼저 고르면 외곽부터 배치됩니다", 17, Ink, Center);
                Label(x, y + 644, 302, "미선택 시 가장 한산한 구역에 배정", 16, Ink, Center);
            }
            else Label(x, y + 602, 302, $"참가 {state.count}명", 20, Ink, Center);
        }

        // Rotate in artwork coordinates before applying the display scale and gutters.
        static void DrawRotatedBox(Vector2 center, float w, float h, float angle, Color color)
        {
            var saved = GUI.matrix;
            GUI.matrix = saved * Matrix4x4.TRS(center, Quaternion.Euler(0, 0, angle), Vector3.one);
            Box(-w / 2, -h / 2, w, h, color);
            GUI.matrix = saved;
        }

        static readonly string[] ZoneLevels = { "비어 있음", "여유", "보통", "혼잡" };
        static readonly Vector2[] ZoneLabels = {
            new Vector2(480,180), new Vector2(680,241), new Vector2(680,375),
            new Vector2(480,436), new Vector2(280,375), new Vector2(280,241)
        };

        void DrawZones()
        {
            GUI.DrawTexture(new Rect(8, 124, 1096, 714), lobbyPaper);
            Label(36, 162, 1030, "휴대폰에서 시작 구역을 선택하세요", 28, Ink, Center);
            GUI.color = new Color(.78f, .78f, .78f);
            GUI.DrawTexture(ArenaRect, background, ScaleMode.ScaleToFit);
            GUI.color = Color.white;
            var center = new Vector2(68 + 480, 215 + 308);
            Box(center.x - 386, center.y - 1, 769, 2, Gold);
            float angle = Mathf.Atan(1.1f) * Mathf.Rad2Deg;
            DrawRotatedBox(center, 366, 2, angle, Gold);
            DrawRotatedBox(center, 366, 2, -angle, Gold);
            for (int i = 0; i < ZoneLabels.Length && i < state.density.Length; i++)
            {
                var p = ZoneLabels[i] + new Vector2(68, 215);
                int level = Mathf.Clamp(state.density[i], 0, 3);
                var color = level switch { 0 => Ink, 1 => Jade, 2 => Ink, _ => Vermilion };
                GUI.DrawTexture(new Rect(p.x-66, p.y-36, 132, 72), lobbyPaper);
                Label(p.x-66, p.y-34, 132, ((char)('A'+i)).ToString(), 23, Ink, Center);
                Label(p.x-66, p.y-2, 132, ZoneLevels[level], 19, color, Center);
            }
            DrawObserverInvite(1150, 124, true);
        }

        Texture2D SectArt(string sect) => sect switch
        {
            "hwasan" => hwasanArt,
            "shaolin" => shaolinArt,
            "tang" => tangArt,
            _ => null
        };

        void DrawResult(float age)
        {
            var result = state.result;
            bool won = result.winner > 0;
            var champion = won ? SectArt(result.sect) : null;
            float center = champion ? 817 : 720;
            float lift = Mathf.SmoothStep(26, 0, age / .85f);
            GUI.DrawTexture(new Rect(center - 426, 148, 852, 670), resultPaper);
            if (champion)
                GUI.DrawTexture(new Rect(-94, 111 + lift, 554, 698), champion, ScaleMode.ScaleToFit);
            GUI.DrawTexture(new Rect(center - 65, 88, 130, 130), medallion);
            Label(center - 61, 135, 122, "종막", 24, Vermilion, Center);
            Label(center - 260, 213, 520, "최 종 판 정", 23, Jade, Center);
            string title = won ? result.nickname + " 우승" : "무승부";
            int size = title.Length > 10 ? 46 : 68;
            Label(center - 380, 283 - size * .5f + lift, 760, title, size, Vermilion, Center);
            if (won && !string.IsNullOrEmpty(result.victoryLine))
            {
                Label(center - 360, 338, 720, "오랜 망설임 끝에 현자는 말했다.", 22, Ink, Center);
                text.fontSize = 24;
                text.normal.textColor = Ink;
                text.wordWrap = true;
                GUI.Label(new Rect(center - 365, 371, 730, 107), "“" + result.victoryLine + "”", text);
                text.wordWrap = false;
            }
            else
            {
                string reason = result.reason switch
                {
                    "health" => "동시 탈락 · 직전 체력 우세",
                    "draw" => "동시 탈락 · 직전 체력 동률",
                    _ => "최후의 생존자"
                };
                Label(center - 360, 386, 720, reason, 26, Ink, Center);
            }

            bool kills = result.topKills?.value > 0;
            bool damage = result.topDamage?.value > 0;
            if (kills) DrawLeader(center - (damage ? 392 : 192), "최다 킬", result.topKills, "킬", age - .2f);
            if (damage) DrawLeader(center + (kills ? 8 : -192), "최다 딜", result.topDamage, "", age - .36f);
            Label(center - 370, 680, 740, $"참가 {state.count}명     ·     전투 {state.tick * room.rules.tickMs / 1000}초", 21, Ink, Center);
            if (state.acceptingNext)
            {
                GUI.DrawTexture(new Rect(1260, 546, 219, 287), invitePaper);
                DrawCode(1278, 565, 183);
                Label(1260, 767, 219, "다음 경기 참가", 20, Jade, Center);
                Label(center - 370, 730, 740, $"다음 경기 방 번호   {state.roomNumber}", 25, Ink, Center);
            }
            else Label(center - 370, 730, 740, "결과를 확인한 뒤 각자 로비로 돌아가세요.", 22, Ink, Center);
        }

        void DrawLeader(float x, string category, RoundLeader leader, string unit, float age)
        {
            float y = 490 + Mathf.SmoothStep(20, 0, age / .5f);
            GUI.DrawTexture(new Rect(x, y, 384, 172), scroll);
            var art = SectArt(leader.sect);
            if (art)
            {
                // Each full-body painting has a different pose. Frame the face and
                // shoulders above the scroll's lower rod without stretching the art.
                float left = leader.sect switch
                {
                    "shaolin" => .30f,
                    "tang" => .235f,
                    _ => .12f
                };
                const float width = .61f;
                float height = width * art.width / art.height * 166 / 157;
                GUI.DrawTextureWithTexCoords(new Rect(x + 3, y - 7, 157, 166), art,
                    new Rect(left, 1 - height, width, height));
            }
            float start = x + (art ? 157 : 8);
            float span = art ? 218 : 368;
            Label(start, y + 20, span, category, 22, Jade, Center);
            int size = leader.nickname?.Length > 9 ? 16 : 22;
            Label(start, y + 80 - size * .5f, span, leader.nickname, size, Ink, Center);
            Label(start, y + 105, span, $"{leader.value:N0}{unit}", 28, Vermilion, Center);
        }
    }
}
