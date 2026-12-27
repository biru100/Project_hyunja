using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace Hyunja
{
    // These fields are populated by JsonUtility from the read-only /screen socket.
    [Serializable] internal class AugmentOption
    {
        public string id = "", name = "";
        public float reach, width;
        public int travel, fade;
    }

    [Serializable] internal class ArenaRules
    {
        public int width = 0, height = 0, maxHp = 0, speed = 5, tickMs = 0, windup = 0, reach = 0, halfArc = 0;
        public AugmentOption[] augments = Array.Empty<AugmentOption>();
    }

    [Serializable] internal class Welcome
    {
        public string qr = "", url = "";
        public ArenaRules rules = null;
    }

    [Serializable] internal class SwordCut
    {
        public int tick, ticks;
        public bool right;
    }

    [Serializable] internal class Fighter
    {
        public int scentTarget = 0, scentAge = 0;
        public bool scentMoving = false, fivePoisons = false;
        public bool poisonStrong = false;
        public int poisonAge = 0, poisonStage = 0, mountainMark = 0, mountainBreaks = 0;
        public int id = 0, x = 0, y = 0, hp = 0, impact = 0, knockback = 0, walkFrame = 0, hair = 0, shield = 0;
        public string mode = "", augment = "", nickname = "";
        public SwordCut cut;
        public int actionMask = 0, aim = -1, stunUntil = 0, force = 0;
        public float reach = 0, width = 0;
        public bool hidden = false;
        public bool spraying;
        public bool online = false;
    }

    [Serializable] internal class Swing
    {
        public int from = 0, tick = 0, x = 0, y = 0;
        public float angle = 0;
        public bool thrust, strong, followUp, quick;
        public int pull;
        public int force;
        public float reach, width;
    }

    [Serializable] internal class PlumCut
    {
        public int id, target, x, y;
    }

    [Serializable] internal class Hazard
    {
        public int id, batch, start, due;
        public float x, y, radius, endX, endY, travel, angle;
        public int owner, target, until, guards, pose;
        public bool right;
        public PlumCut[] cuts;
        public string kind = "";
    }

    [Serializable] internal class PlumImage
    {
        public int x, y, until, hair, walkFrame;
        public bool right;
    }

    [Serializable] internal class Hit
    {
        public string kind = "";
        public int id = 0, tick = 0, from = 0, to = 0, damage = 0, hp = 0;
        public bool miss = false;
        public string Result => damage > 0 ? $"−{damage}" : miss ? "MISS" : "BLOCK";
    }

    [Serializable] internal class CombatFeedback
    {
        public int tick, owner, target, x, y, value;
        public string kind = "";
    }

    [Serializable] internal class Finalist
    {
        public int id = 0, hp = 0;
    }

    [Serializable] internal class RoundLeader
    {
        public string nickname = "";
        public int value = 0;
    }

    [Serializable] internal class RoundResult
    {
        public int winner = 0;
        public string reason = "", nickname = "", victoryLine = "";
        public Finalist[] finalists = Array.Empty<Finalist>();
        public RoundLeader topKills = null, topDamage = null;
    }

    [Serializable] internal class LobbyMember
    {
        public int id = 0;
        public string nickname = "";
        public bool online = false;
    }

    [Serializable] internal class FeatureEvent
    {
        public int id = 0, tick = 0, seq = 0;
        public string title = "", detail = "";
    }

    [Serializable] internal class BroadcastView
    {
        public FeatureEvent focus = null;
    }

    [Serializable] internal class BattleState
    {
        public int tick = 0, count = 0, alive = 0;
        public int required = 0, bots = 0;
        public int selecting = 0, picked = 0, remaining = 0, entering = 0, spectators = 0;
        public LobbyMember[] roster = Array.Empty<LobbyMember>();
        public string notice = "";
        public bool canJoin = false;
        public string phase = "";
        public int[] density = Array.Empty<int>();
        public RoundResult result = null;
        public BroadcastView broadcast = null;
        public Fighter[] players = Array.Empty<Fighter>();
        public Hit[] hits = Array.Empty<Hit>();
        public CombatFeedback[] feedback = Array.Empty<CombatFeedback>();
        public Swing[] swings = Array.Empty<Swing>();
        public Hazard[] cues = Array.Empty<Hazard>(), walls = Array.Empty<Hazard>();
        public PlumImage[] images = Array.Empty<PlumImage>();
        public Hazard[] hazards = Array.Empty<Hazard>();
    }

    public sealed class ArenaScreen : MonoBehaviour
    {
        static readonly Color Navy = new Color32(11, 21, 39, 255);
        static readonly Color Panel = new Color32(21, 39, 65, 255);
        static readonly Color Mint = new Color32(89, 227, 186, 255);
        static readonly Color Gold = new Color32(255, 211, 128, 255);
        static readonly Color PlumRing = new Color32(255, 173, 197, 255);
        static readonly Color MarkRing = new Color32(255, 149, 58, 255);
        static readonly Color Red = new Color32(255, 151, 118, 255);
        static readonly Color Blue = new Color32(149, 199, 255, 255);
        static readonly Color Dim = new Color32(164, 184, 207, 255);
        static readonly Color Edge = new Color32(9, 24, 45, 255);
        static readonly Color Coral = new Color32(255, 172, 130, 255);
        static readonly Color Amber = new Color32(255, 218, 128, 255);
        static readonly Color JadeWind = new Color32(103, 243, 192, 255);
        static readonly Color Venom = new Color32(216, 151, 255, 255);
        static readonly Color ContactLight = new Color32(255, 249, 218, 255);

        static readonly Color Ink = new Color32(46, 37, 28, 255);
        static readonly Color Jade = new Color32(18, 84, 68, 255);
        static readonly Color Vermilion = new Color32(146, 49, 19, 255);
        Texture2D logo, plumSeal, lotusSeal, leafSeal;
        Texture2D landscape, lobbyPaper, invitePaper, resultPaper;

        ArenaFeed feed;
        ArenaLighting lighting;
        bool compact;
        Welcome room;
        BattleState state;
        Texture2D qr, characters, attack, attackStrong, dustSheet, thrust, background;
        Texture2D strongWind, strongScent;
        Texture2D skillFist, quickFist, hundredStep, scentSheet, poisonSheet, strongPoisonSheet, mountainMarkSheet, skillGold, skillMint, skillWall, poisonWind, skillFan, skillRain, skillInk, skillPlum, skillPlumBlink;
        Texture2D qiGuard, qiGuardHit;
        readonly HashSet<int> qiLabels = new();
        Texture2D veilBack, veilFront, parry, forceStack, forceCombo, whirlBack, whirlFront;
        const int ForceFrames = 33;
        readonly Dictionary<int, List<double>> mountainBursts = new();
        readonly Dictionary<int, double[]> forceMarks = new();
        readonly List<(Swing blade, double start)> forceCombos = new();
        readonly List<(Swing swing, double start)> specialPunches = new();
        Texture2D plumAfterimage, diamondBody, rebound;
        Texture2D wallImpact, fallingRock, arrowPath, arrowShot;
        readonly List<Hazard> rockTails = new();
        Texture2D lionRoar, wallPalm, weight, guarding, step;
        readonly List<PlumImage> afterimages = new();
        // HU1 leaves the snapshot after eight ticks. Keep its original line through the petal tail.
        readonly List<Hazard> inkSlashes = new();
        readonly List<Hazard> fanTails = new();
        readonly List<Hazard> plumBlinks = new();
        readonly HashSet<int> blinking = new();
        readonly Dictionary<(int owner, int slot), Vector2> plumAnchors = new();
        const int InkFrames = 73;
        readonly Dictionary<int, Hazard> flurries = new();
        const float DustSeconds = 0.3f;
        readonly List<(Vector2 center, double start)> dust = new();
        AugmentOption fist, fan;
        double arrived;
        const float SlashSeconds = 0.3f;
        readonly List<(Vector2 center, float angle, double start, float reach, bool strong)> slashes = new();
        readonly Dictionary<int, Fighter> fighters = new();
        const double FlashSeconds = .032, ReboundSeconds = .12, ImpactSeconds = .22;
        readonly Dictionary<int, Impact> impacts = new();
        readonly Dictionary<int, double> diamondFlashes = new();
        readonly Dictionary<(int tick, int target), (int attacker, int damage)> contacts = new();
        readonly List<(Vector2 center, float radius, double start, bool strong)> winds = new();
        readonly List<(CombatFeedback cue, Accent accent, double start, bool echo)> accents = new();
        int firstVisibleTick;
        readonly Dictionary<int, AttackMotion> motions = new();
        // Frame playback survives the short lunge and simultaneous hit recoil.
        readonly Dictionary<int, (double start, double duration, bool repeat)> attackPoses = new();
        readonly HashSet<int> facingRight = new();

        // Sample position, shadow, labels and attached effects on the same clock.
        // A snapshot only carries the endpoint. Never integrate velocity beyond it.
        readonly Dictionary<int, Travel> travel = new();
        readonly HashSet<int> landings = new();
        double motionTime, travelUntil;
        bool settling;

        readonly struct Travel
        {
            readonly Vector2 from, initial, stride;
            readonly float brake;
            readonly double start, hold;
            readonly bool pushed;

            public Travel(Vector2 from, Vector2 delta, Vector2 weight, float speed,
                          bool pushed, double now, double hold)
            {
                this.from = from;
                this.pushed = pushed;
                start = now;
                this.hold = pushed ? .017 : hold;
                initial = pushed ? delta.normalized * 1.8f : Vector2.ClampMagnitude(weight, 1);
                stride = pushed || speed <= 0 ? Vector2.zero : Vector2.ClampMagnitude(delta / speed, 1);
                // Only brake when over a quarter of the previous forward speed is lost.
                float retained = initial.sqrMagnitude > 0 ? Vector2.Dot(initial, stride) / initial.sqrMagnitude : 1;
                brake = pushed ? 0 : Mathf.Clamp01((.75f - retained) * 2);
            }

            public float Progress(double now)
            {
                float t = Mathf.Clamp01((float)((now - start - hold) / (.1 - hold)));
                return pushed ? t * (2 - t) : t;
            }

            public Vector2 Position(Vector2 target, double now) => Vector2.Lerp(from, target, Progress(now));

            // Match the phone's foot pivot, braking pulse and idle recovery.
            public Vector2 Weight(double now)
            {
                float t = Mathf.Max(0, (float)((now - start) * 10));
                if (t >= 1) return stride * Mathf.SmoothStep(1, 0, (t - 1) / .8f);
                float blend = Mathf.SmoothStep(0, 1, t);
                float carry = 1 - blend + brake * 16 * t * t * (1 - t) * (1 - t);
                return initial * carry + stride * blend;
            }
        }

        void ApplyStride(Fighter actor, ref Vector2 scale, ref float lean)
        {
            if (actor.hp <= 0 || attackPoses.ContainsKey(actor.id) || !travel.TryGetValue(actor.id, out var path)) return;
            var tilt = path.Weight(motionTime);
            lean = tilt.x * 4;
            scale.x += .015f * Mathf.Abs(tilt.y);
            scale.y -= .026f * Mathf.Abs(tilt.y) + .009f * Mathf.Abs(tilt.x);
        }

        readonly struct Impact
        {
            readonly Fighter previous;
            readonly int first, second;
            readonly double start, last;
            readonly (double hold, float depth) firstBand, secondBand;
            readonly Vector2 firstPush, secondPush;

            public Impact(Fighter previous, int first, int second, double now, double tickSeconds,
                          int damage, int nextDamage, Vector2 firstPush, Vector2 secondPush)
            {
                this.previous = previous;
                this.first = first;
                this.second = second;
                this.firstPush = firstPush;
                this.secondPush = secondPush;
                start = now;
                last = now + (second != 0 ? tickSeconds : 0);
                firstBand = Band(damage);
                secondBand = Band(nextDamage);
            }

            // Match the phone's damage bands. Public deformation is half strength.
            static (double, float) Band(int damage) => damage switch
            {
                <= 6 => (.04, .06f),
                <= 15 => (.055, .09f),
                <= 29 => (.07, .115f),
                _ => (.085, .14f)
            };

            (double hold, float depth) Strength(double now) => second != 0 && now >= last ? secondBand : firstBand;

            double Age(double now) => now - (now >= last ? last : start);
            int Kind(double now) => second != 0 && now >= last ? second : first;
            public double Hold => first == 1 ? .05 : firstBand.hold;
            public bool Finished(double now) => now - last >= ImpactSeconds;
            public Fighter Pose(Fighter p, double now) => Age(now) < (Kind(now) == 1 ? .05 : Strength(now).hold) ? previous : p;

            public Vector2 Sample(double now, out int flash, out Vector2 offset)
            {
                int kind = Kind(now);
                double age = Age(now);
                flash = age < FlashSeconds ? kind : 0;
                float depth = kind == 1 ? .04f : Strength(now).depth;
                double hold = kind == 2 && Strength(now).hold >= .07 ? Strength(now).hold - FlashSeconds : 0;
                float t = Mathf.SmoothStep(0, 1, (float)((age - hold) / (ReboundSeconds - hold)));
                offset = (second != 0 && now >= last ? secondPush : firstPush) * (1 - t);
                var stretch = new Vector2(-.5f, .75f);
                var shape = age < ReboundSeconds
                    ? Vector2.Lerp(new Vector2(1, -1), stretch, t)
                    : stretch * Mathf.SmoothStep(1, 0, (float)((age - ReboundSeconds) / (ImpactSeconds - ReboundSeconds)));
                return Vector2.one + shape * depth;
            }
        }

        enum Motion { Slash, Aim, Punch, Spray }

        readonly struct AttackMotion
        {
            public readonly Motion kind;
            readonly Vector2 direction;
            readonly double start;
            readonly float charge;

            public AttackMotion(Motion kind, Vector2 direction, double now, float charge = 0)
            {
                this.kind = kind;
                this.direction = direction;
                this.charge = charge;
                start = now;
            }

            public float AimProgress(double now) => Mathf.Clamp01((float)((now-start)/.2));
            public float Charge(double now) => kind == Motion.Aim ? Mathf.SmoothStep(0, 1, (float)((now-start)/.3)) : 0;

            // Local presentation only. Keep the battle position and the UI anchored.
            public bool Apply(double now, ref Vector2 scale, ref Vector2 offset, ref float lean)
            {
                if (kind == Motion.Aim)
                {
                    float amount = Charge(now);
                    offset = direction * (-3 * amount);
                    scale.y = 1 - .1f * amount;
                    return true;
                }

                bool slash = kind == Motion.Slash;
                float age = (float)(now-start);
                float peak = slash ? .04f : .05f;
                float recoil = peak + (slash ? .05f : .08f);
                float end = recoil + (slash ? .09f : kind == Motion.Spray ? .12f : .15f);
                if (age >= end) return false;
                float Blend(float from, float to, float a, float b) => Mathf.SmoothStep(from, to, (age-a)/(b-a));
                if (kind == Motion.Spray)
                {
                    float size = age < peak ? Blend(1, .92f, 0, peak) :
                        age < recoil ? Blend(.92f, 1.1f, peak, recoil) : Blend(1.1f, 1, recoil, end);
                    scale = Vector2.one * size;
                    return true;
                }

                float power = age < peak ? Blend(0, 1, 0, peak) :
                    age < recoil ? Blend(1, -.5f, peak, recoil) : Blend(-.5f, 0, recoil, end);
                float windup = age < peak ? charge * (1 - power) : 0;
                offset = direction * ((slash ? 4 : 6) * power - 3 * windup);
                scale.y = 1 - .1f * windup;
                lean = direction.x * (slash ? 8 : 10) * power;
                return true;
            }
        }
        readonly List<Rect> occupied = new();
        double receivedAt;
        GUIStyle text, numberStyle;
        readonly Dictionary<int,(GUIContent label, float width)> numbers = new();
        Font font;
        bool ownsFont;
        bool connected;
        bool previousRunInBackground;

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.BeforeSceneLoad)]
        static void Install()
        {
            SceneManager.sceneLoaded -= LoadScreen;
            SceneManager.sceneLoaded += LoadScreen;
        }

        static void LoadScreen(Scene scene, LoadSceneMode mode)
        {
            if (scene.path != "Assets/Scenes/SampleScene.unity" || FindAnyObjectByType<ArenaScreen>()) return;
            var root = new GameObject("Hyunja - Arena Screen");
            SceneManager.MoveGameObjectToScene(root, scene);
            root.AddComponent<ArenaScreen>();
        }

        static Texture2D LoadSheet(string name)
        {
            var sheet = Resources.Load<TextAsset>(name);
            var texture = new Texture2D(2, 2, TextureFormat.RGBA32, false) { filterMode = FilterMode.Point };
            ImageConversion.LoadImage(texture, sheet.bytes, true);
            return texture;
        }

        void OnEnable()
        {
            previousRunInBackground = Application.runInBackground;
            Application.runInBackground = true;
            logo = LoadSheet("UI_C01_Logo_Original_2x.png");
            plumSeal = LoadSheet("UI_S03_Emblem_Hwasan_2x.png");
            lotusSeal = LoadSheet("UI_S03_Emblem_Shaolin_2x.png");
            leafSeal = LoadSheet("UI_S03_Emblem_Tang_2x.png");
            landscape = LoadSheet("UI_C01_Landscape_Source_1x.png");
            lobbyPaper = LoadSheet("UI_W01_Lobby_Default_1x.png");
            invitePaper = LoadSheet("UI_W03_Invite_Default_1x.png");
            resultPaper = LoadSheet("UI_R03_Result_Landscape_1x.png");
            foreach (var sheet in new[] { logo, plumSeal, lotusSeal, leafSeal, landscape, lobbyPaper, invitePaper, resultPaper })
                sheet.filterMode = FilterMode.Bilinear;
            background = LoadSheet("BG.png");
            background.filterMode = FilterMode.Bilinear;
            characters = LoadSheet("Characters.png");
            lighting = new ArenaLighting(transform, characters);
            attack = LoadSheet("Attack.png");
            attackStrong = LoadSheet("AttackStrong.png");
            dustSheet = LoadSheet("FootDust.png");
            thrust = LoadSheet("Thrust.png");
            skillFist = LoadSheet("SkillFist.png");
            quickFist = LoadSheet("SkillQuickFist.png");
            strongWind = LoadSheet("SkillPoisonWindStrong.png");
            strongScent = LoadSheet("SkillSoulScentStrong.png");
            scentSheet = LoadSheet("SkillSoulScent.png");
            poisonSheet = LoadSheet("SkillPoisonStack.png");
            strongPoisonSheet = LoadSheet("SkillPoisonStackStrong.png");
            mountainMarkSheet = LoadSheet("SkillMountainBreakFistMark.png");
            hundredStep = LoadSheet("SkillHundredStepFist.png");
            skillGold = LoadSheet("SkillGold.png");
            skillMint = LoadSheet("SkillMint.png");
            skillWall = LoadSheet("SkillWall.png");
            poisonWind = LoadSheet("SkillPoisonWind.png");
            skillFan = LoadSheet("SkillFan.png");
            skillRain = LoadSheet("SkillRain.png");
            skillInk = LoadSheet("SkillInkSlash.png");
            skillPlum = LoadSheet("SkillPlumSeal.png");
            skillPlumBlink = LoadSheet("SkillPlumBlink.png");
            diamondBody = LoadSheet("SkillDiamondBody.png");
            lionRoar = LoadSheet("SkillLionRoar.png");
            wallImpact = LoadSheet("SkillWallImpact.png");
            fallingRock = LoadSheet("SkillFallingRock.png");
            arrowPath = LoadSheet("SkillArrowPath.png");
            arrowShot = LoadSheet("SkillArrowShot.png");
            wallPalm = LoadSheet("SkillWallBreakPalm.png");
            weight = LoadSheet("SkillThousandWeight.png");
            guarding = LoadSheet("SkillGuardingQi.png");
            step = LoadSheet("SkillDiamondStep.png");
            rebound = LoadSheet("SkillRebound.png");
            plumAfterimage = LoadSheet("SkillPlumAfterimage.png");
            qiGuard = LoadSheet("SkillQiGuard.png");
            qiGuardHit = LoadSheet("SkillQiGuardHit.png");
            whirlBack = LoadSheet("SkillWhirlBack.png");
            whirlFront = LoadSheet("SkillWhirlFront.png");
            veilBack = LoadSheet("SkillVeilBack.png");
            veilFront = LoadSheet("SkillVeilFront.png");
            parry = LoadSheet("SkillParry.png");
            forceStack = LoadSheet("SkillForceStack.png");
            forceCombo = LoadSheet("SkillForceCombo.png");
            feed = new ArenaFeed(new Uri("ws://127.0.0.1:8788/screen"));
            if (!Application.isBatchMode) StartCoroutine(CaptureDuel());
            font = Resources.Load<Font>("HyeanGungseo-Regular");
            ownsFont = !font;
            if (ownsFont) font = Font.CreateDynamicFontFromOSFont(new[] {"Gungsuh", "궁서", "GungsuhChe", "궁서체", "Batang", "Malgun Gothic", "Apple SD Gothic Neo", "Arial"}, 20);
        }

        void OnDisable()
        {
            StopAllCoroutines();
            feed?.Dispose();
            feed = null;
            lighting?.Dispose();
            lighting = null;
            if (logo) Destroy(logo);
            if (plumSeal) Destroy(plumSeal);
            if (lotusSeal) Destroy(lotusSeal);
            if (leafSeal) Destroy(leafSeal);
            if (landscape) Destroy(landscape);
            if (lobbyPaper) Destroy(lobbyPaper);
            if (invitePaper) Destroy(invitePaper);
            if (resultPaper) Destroy(resultPaper);
            if (background) Destroy(background);
            if (characters) Destroy(characters);
            if (attack) Destroy(attack);
            if (attackStrong) Destroy(attackStrong);
            if (dustSheet) Destroy(dustSheet);
            dust.Clear();
            if (thrust) Destroy(thrust);
            if (skillFist) Destroy(skillFist);
            if (quickFist) Destroy(quickFist);
            if (strongWind) Destroy(strongWind);
            if (strongScent) Destroy(strongScent);
            if (scentSheet) Destroy(scentSheet);
            if (poisonSheet) Destroy(poisonSheet);
            if (strongPoisonSheet) Destroy(strongPoisonSheet);
            if (mountainMarkSheet) Destroy(mountainMarkSheet);
            if (hundredStep) Destroy(hundredStep);
            if (skillGold) Destroy(skillGold);
            if (skillMint) Destroy(skillMint);
            if (skillWall) Destroy(skillWall);
            if (poisonWind) Destroy(poisonWind);
            if (skillFan) Destroy(skillFan);
            if (skillRain) Destroy(skillRain);
            if (skillInk) Destroy(skillInk);
            if (skillPlum) Destroy(skillPlum);
            if (skillPlumBlink) Destroy(skillPlumBlink);
            if (diamondBody) Destroy(diamondBody);
            if (lionRoar) Destroy(lionRoar);
            if (wallImpact) Destroy(wallImpact);
            if (fallingRock) Destroy(fallingRock);
            if (arrowPath) Destroy(arrowPath);
            if (arrowShot) Destroy(arrowShot);
            if (wallPalm) Destroy(wallPalm);
            if (weight) Destroy(weight);
            if (guarding) Destroy(guarding);
            if (step) Destroy(step);
            if (rebound) Destroy(rebound);
            if (plumAfterimage) Destroy(plumAfterimage);
            if (qiGuard) Destroy(qiGuard);
            if (qiGuardHit) Destroy(qiGuardHit);
            if (whirlBack) Destroy(whirlBack);
            if (whirlFront) Destroy(whirlFront);
            if (veilBack) Destroy(veilBack);
            if (veilFront) Destroy(veilFront);
            if (parry) Destroy(parry);
            if (forceStack) Destroy(forceStack);
            if (forceCombo) Destroy(forceCombo);
            ResetEffects();
            fighters.Clear();
            if (qr) Destroy(qr);
            if (ownsFont && font) Destroy(font);
            text = null;
            numberStyle = null;
            numbers.Clear();
            state = null;
            room = null;
            connected = false;
            Application.runInBackground = previousRunInBackground;
        }

        void Update()
        {
            // A hidden Game view can stop repainting while snapshots keep arriving.
            double now = Time.unscaledTimeAsDouble;
            for (int i = winds.Count - 1; i >= 0; i--)
                if (now - winds[i].start >= .5) winds.RemoveAt(i);
            for (int i = specialPunches.Count - 1; i >= 0; i--)
                if (now - specialPunches[i].start >= (specialPunches[i].swing.quick ? 13.0/30 : .5)) specialPunches.RemoveAt(i);

            for (int i = forceCombos.Count - 1; i >= 0; i--)
                if ((now - forceCombos[i].start) * 30 >= ForceFrames) forceCombos.RemoveAt(i);

            for (int i = slashes.Count - 1; i >= 0; i--)
                if (now - slashes[i].start >= SlashSeconds) slashes.RemoveAt(i);

            for (int i = dust.Count - 1; i >= 0; i--)
                if (now - dust[i].start >= DustSeconds) dust.RemoveAt(i);

            for (int i = accents.Count - 1; i >= 0; i--)
                if (now - accents[i].start >= Lifetime(accents[i].accent)) accents.RemoveAt(i);

            for (int i = damageLabels.Count - 1; i >= 0; i--)
                if (now - damageLabels[i].start >= DamageSeconds) damageLabels.RemoveAt(i);

            motionTime = now;
            connected = feed.Read(out string greeting, out string frame);
            if (!connected)
            {
                ClearReplay();
                lighting.Reset();
                return;
            }
            if (greeting != null)
            {
                lighting.Reset();
                numbers.Clear();
                state = null;
                dust.Clear();
                ResetEffects();
                fighters.Clear();
                room = JsonUtility.FromJson<Welcome>(greeting);
                fan = Array.Find(room.rules.augments, option => option.id == "tang");
                fist = Array.Find(room.rules.augments, option => option.id == "shaolin");
                if (qr) Destroy(qr);
                qr = new Texture2D(2, 2, TextureFormat.RGBA32, false) { filterMode = FilterMode.Point };
                ImageConversion.LoadImage(qr, Convert.FromBase64String(room.qr), true);
            }
            bool relayout = false;
            if (frame != null)
            {
                var next = JsonUtility.FromJson<BattleState>(frame);
                // Finish sampling the old layout at the packet time, even between render frames.
                if (state?.phase == "battle" && state.alive > DetailLimit && state.tick != next.tick)
                    SampleCrowd();
                UpdateDust(next, now);
                lighting.Snapshot(state, next, fighters);
                UpdateEffects(next, now);
                UpdateBroadcast(next, now);
                relayout = state == null || state.tick != next.tick || state.phase != next.phase;
                state = next;
                arrived = now;
                compact = CompactLabels();
            }
            if (state == null || room == null || state.phase == "waiting" || state.phase == "countdown")
                return;
            // Populate the camera before URP renders. IMGUI draws its texture later in this frame.
            bool updateBodies = frame != null || settling || impacts.Count > 0 || motions.Count > 0 || attackPoses.Count > 0;
            updateBodies |= diamondFlashes.Count > 0;
            settling = now < travelUntil;
            bool dense = state.phase == "battle" && state.alive > DetailLimit;
            // Recompute the normal shot even during a close-up. It must be ready to return
            // to a moving arena, including a 17 → 16 survivor transition.
            bool leavingShot = boardZoom != wideZoom;
            boardZoom = wideZoom;
            boardOffset = wideOffset;
            UpdateCamera(Time.unscaledDeltaTime);
            if (dense && relayout) FrameCrowd();
            wideZoom = boardZoom;
            wideOffset = boardOffset;
            if (shot != null)
            {
                float weight = shot.Weight(now);
                if (!fighters.TryGetValue(shot.owner, out var hero) || hero.hp <= 0 || weight <= 0 && now > shot.start)
                    shot = null;
                else
                {
                    float zoom = dense ? 2.3f : 1.45f;
                    float peak = wideZoom * zoom;
                    var center = Position(hero);
                    var bias = ((shot.contact ?? center) - center) * (.3f * peak);
                    bias.x = Mathf.Clamp(bias.x, -960*.21f, 960*.21f);
                    bias.y = Mathf.Clamp(bias.y, -600*.21f, 600*.21f);
                    // Keep the outer rail in frame at the arena edges.
                    var offset = new Vector2(480,300) - center * peak - bias;
                    offset.x = peak < 1 ? 480*(1-peak) : Mathf.Clamp(offset.x, 960*(1-peak), 0);
                    offset.y = peak < 1 ? 300*(1-peak) : Mathf.Clamp(offset.y, 600*(1-peak), 0);
                    boardOffset = Vector2.Lerp(wideOffset, offset, weight);
                    boardZoom = Mathf.Lerp(wideZoom, peak, weight);
                    bodyRadius = Mathf.RoundToInt(bodyRadius * Mathf.Lerp(1, Mathf.Min(1.6f, zoom), weight));
                }
            }
            bool reframing = leavingShot || shot != null;
            updateBodies |= following || reframing;
            if (dense && (relayout || reframing)) LayoutCrowd(reframing);
            if (dense && updateBodies) SampleCrowd();
            lighting.Begin(updateBodies, ArenaScale * boardZoom, boardOffset);
            if (updateBodies)
            {
                foreach (var p in state.players)
                {
                    if (blinking.Contains(p.id)) continue;
                    var pose = p;
                    var scale = Vector2.one;
                    int flash = 0;
                    var offset = Vector2.zero;
                    float lean = 0;
                    if (impacts.TryGetValue(p.id, out var impact) && !impact.Finished(now))
                    {
                        pose = impact.Pose(p, now);
                        scale = impact.Sample(now, out flash, out offset);
                    }
                    else
                    {
                        impacts.Remove(p.id);
                        if (motions.TryGetValue(p.id, out var motion))
                        {
                            if (!motion.Apply(now, ref scale, ref offset, ref lean)) motions.Remove(p.id);
                        }
                        else ApplyStride(p, ref scale, ref lean);
                    }
                    if (p.hp <= 0 && (dense || pose == p)) continue;
                    int cutFrame = -1;
                    if (attackPoses.TryGetValue(p.id, out var cut))
                    {
                        double age = now - cut.start;
                        if (age >= cut.duration) attackPoses.Remove(p.id);
                        else cutFrame = (int)(4 * age / (cut.repeat ? .15 : cut.duration)) % 4;
                    }
                    if (diamondFlashes.TryGetValue(p.id, out double until))
                    {
                        if (now < until) flash = 3;
                        else diamondFlashes.Remove(p.id);
                    }
                    if (dense && !markers.ContainsKey(p.id)) continue;
                    var center = dense ? markers[p.id] - new Vector2(68,215) : Project(Position(p.hp > 0 ? p : pose));
                    lighting.Body(p, pose, center, bodyRadius, flash, scale, offset, lean, facingRight.Contains(p.id), cutFrame);
                }
            }
            if (state.phase == "battle")
            {
                float tick = state.tick + (float)((now - receivedAt) * 1000 / room.rules.tickMs);
                lighting.Combat(state, fighters, fist, tick, flurries);
                foreach (var slash in slashes)
                    lighting.Blade(slash.center, slash.angle, slash.reach > 0 ? slash.reach : room.rules.reach,
                        BladeProgress(now - slash.start));
            }
            lighting.HideUnused();
        }

        void UpdateDust(BattleState next, double now)
        {
            if (state?.phase != "battle" || next.phase != "battle" || next.tick < state.tick)
            {
                dust.Clear();
                return;
            }
            fighters.Clear();
            foreach (var p in state.players) fighters[p.id] = p;
            foreach (var p in next.players)
            {
                // Frames 1 and 4 touch the ground. Frame 0 also represents idle.
                if (p.hp <= 0 || (p.walkFrame != 1 && p.walkFrame != 4)) continue;
                if ((p.knockback & (next.tick - state.tick > 1 ? 3 : 1)) == 0 &&
                    fighters.TryGetValue(p.id, out var previous) && previous.walkFrame != p.walkFrame)
                    dust.Add((Position(previous), now));
            }
        }

        void DrawDust(float radius)
        {
            int frames = dustSheet.width / dustSheet.height;
            double now = Time.unscaledTimeAsDouble;
            foreach (var puff in dust)
            {
                int index = (int)((now - puff.start) * frames / DustSeconds);
                var rect = new Rect(68 + puff.center.x - radius / 2, 215 + puff.center.y + radius * .4f, radius, radius);
                GUI.DrawTextureWithTexCoords(rect, dustSheet, new Rect(index / (float)frames, 0, 1f / frames, 1));
            }
        }

        void ResetEffects()
        {
            ClearReplay();
            castId = lastFeatureSeq = 0;
            feature = null;
            shot = null;
            castStart = -10;
            following = false;
            wideZoom = boardZoom = 1;
            wideOffset = boardOffset = Vector2.zero;
            rockTails.Clear();
            inkSlashes.Clear();
            fanTails.Clear();
            afterimages.Clear();
            plumBlinks.Clear();
            plumAnchors.Clear();
            blinking.Clear();
            flurries.Clear();
            slashes.Clear();
            forceCombos.Clear();
            specialPunches.Clear();
            forceMarks.Clear();
            mountainBursts.Clear();
            impacts.Clear();
            diamondFlashes.Clear();
            travel.Clear();
            markers.Clear();
            markerPaths.Clear();
            travelUntil = 0;
            settling = false;
            contacts.Clear();
            winds.Clear();
            accents.Clear();
            damageLabels.Clear();
            motions.Clear();
            attackPoses.Clear();
            facingRight.Clear();
        }

        Vector2 Face(int id, float angle)
        {
            float radians = angle * Mathf.Deg2Rad;
            float x = Mathf.Cos(radians);
            // The source art faces left. Keep the previous side near vertical.
            if (x > .15f) facingRight.Add(id);
            else if (x < -.15f) facingRight.Remove(id);
            return new Vector2(x, Mathf.Sin(radians));
        }

        Vector2 Push(Fighter target, int id, int kind)
        {
            if (kind != 2 || target.hp <= 0 ||
                id == 0 || !fighters.TryGetValue(id, out var source) || source.hp <= 0)
                return Vector2.zero;
            return new Vector2(target.x-source.x, target.y-source.y).normalized * 2;
        }

        void UpdateEffects(BattleState next, double now)
        {
            bool transition = state == null || next.tick < state.tick ||
                              (next.phase != "battle" && next.phase != "finished");
            if (transition)
            {
                ResetEffects();
                firstVisibleTick = next.tick;
            }
            else if (next.tick == state.tick && next.phase == state.phase) return;

            // Each snapshot contains all casts of the last 16 ticks, in order.
            // Keep the petals for 17 more ticks without retransmitting expired casts.
            afterimages.RemoveAll(image => next.tick >= image.until + 17);
            int lastTick = transition || state.phase != "battle" ? -1 : state.tick;
            if (next.images != null) foreach (var image in next.images)
                if (image.until - 16 > lastTick) afterimages.Add(image);

            if (next.phase != "battle")
            {
                rockTails.Clear();
                inkSlashes.Clear();
                fanTails.Clear();
            }
            else
            {
                // Debris remains visible after the server drops the hazard. Never replay a hit.
                rockTails.RemoveAll(h => next.tick-h.due >= 22);
                foreach (var h in next.hazards)
                    if (h.kind == "rock" && next.tick >= h.due && !rockTails.Exists(old => old.id == h.id))
                        rockTails.Add(h);
                // Freeze the last pull position when the caster is released.
                fanTails.RemoveAll(c => next.tick - c.start >= 40);
                foreach (var cue in next.cues)
                {
                    if (cue.kind != "TU1") continue;
                    int index = fanTails.FindIndex(c => c.owner == cue.owner);
                    if (index < 0) fanTails.Add(cue);
                    else fanTails[index] = cue;
                }
                inkSlashes.RemoveAll(c => next.tick - c.start >= InkFrames);
                foreach (var cue in next.cues)
                    if (cue.kind == "HU1" && !inkSlashes.Exists(c => c.owner == cue.owner && c.start == cue.start))
                        inkSlashes.Add(cue);
            }

            // The server sends the landing only briefly. Keep its frozen points for the tail.
            blinking.Clear();
            landings.Clear();
            plumBlinks.RemoveAll(c => c.kind == "HU3" || next.tick - c.start >= 60);
            foreach (var cue in next.cues)
            {
                if (cue.kind == "SU3" && cue.start > lastTick) landings.Add(cue.owner);
                if (cue.kind == "HU3") blinking.Add(cue.owner);
                else if (cue.kind != "HU3Bloom" ||
                         plumBlinks.Exists(c => c.owner == cue.owner && c.start == cue.start)) continue;
                plumBlinks.Add(cue);
                landings.Add(cue.owner);
            }

            if (plumBlinks.Count == 0) plumAnchors.Clear();

            // An initial snapshot restores mature blossoms. Only animate newly gained stacks.
            foreach (var p in next.players)
            {
                // Bit zero is the current tick. Never replay history after a cut.
                if (lastTick >= 0 && p.mountainBreaks != 0 && fighters.ContainsKey(p.id))
                    for (int age = 0; age < 8 && next.tick - age > lastTick; age++)
                    {
                        if ((p.mountainBreaks & (1 << age)) == 0) continue;
                        if (!mountainBursts.TryGetValue(p.id, out var bursts))
                            mountainBursts[p.id] = bursts = new List<double>();
                        bursts.Add(now - age * room.rules.tickMs / 1000.0);
                    }
                if (p.force == 0) { forceMarks.Remove(p.id); continue; }
                if (!forceMarks.TryGetValue(p.id, out var starts))
                    forceMarks[p.id] = starts = new double[3];
                int held = !transition && fighters.TryGetValue(p.id, out var prev) ? prev.force : 0;
                for (int i = held; i < p.force; i++) starts[i] = transition ? now - 1 : now;
            }
            receivedAt = now;
            fighters.Clear();
            foreach (var p in next.players) fighters[p.id] = p;
            flurries.Clear();
            diamondFlashes.Clear();
            foreach (var cue in next.cues)
            {
                if (cue.kind is "SU1" or "SU1Finish") flurries[cue.owner] = cue;
                if (cue.kind == "S07Hit" && next.tick - cue.start < 2)
                    diamondFlashes[cue.owner] = now + (2 + cue.start - next.tick) * room.rules.tickMs * .001;
            }
            // A pull lasts 500 ms, 100 ms longer than the swing record.
            foreach (var s in next.swings)
            {
                if (!s.thrust || s.tick > next.tick || s.tick <= lastTick) continue;
                for (int i = specialPunches.Count - 1; i >= 0; i--)
                    if (specialPunches[i].swing.from == s.from) specialPunches.RemoveAt(i);
                if (s.pull > 0 || s.quick) specialPunches.Add((s, now - (next.tick - s.tick) * room.rules.tickMs / 1000.0));
            }
            if (transition || state.phase != "battle") return;

            // Two consecutive sprays can share a snapshot. A smoke step leaves its wind behind.
            foreach (var p in next.players)
            {
                if (p.augment != "tang" || !p.spraying || p.hp <= 0) continue;
                for (int age = 1; age >= 0; age--)
                {
                    int tick = next.tick - age;
                    if (tick <= lastTick || (p.actionMask & (1 << age)) == 0) continue;
                    var at = new Vector2(p.x, p.y);
                    float radius = p.reach > 0 ? p.reach : fan.reach;
                    foreach (var cue in next.feedback ?? Array.Empty<CombatFeedback>())
                    {
                        if (cue.owner != p.id || cue.tick != tick || cue.kind is not ("T13" or "T07" or "T15")) continue;
                        at = new Vector2(cue.x, cue.y);
                        // Only the newer release has a radius in a double snapshot.
                        if (age == 1 && p.actionMask == 3)
                            radius = cue.kind switch { "T13" => 64.8f, "T15" => 115.2f, _ => fan.reach };
                        break;
                    }
                    winds.Add((at, radius, now - age * room.rules.tickMs * .001, p.fivePoisons));
                }
            }

            // A swing can hit any number of players, including zero. Only animate new releases.
            foreach (var swing in next.swings)
            {
                if (swing.tick <= state.tick || swing.tick > next.tick) continue;
                if (!swing.followUp && next.phase == "battle" && fighters.TryGetValue(swing.from, out var owner) &&
                    owner.hp > 0 && !owner.hidden && owner.stunUntil <= next.tick)
                {
                    if (swing.thrust)
                        attackPoses[owner.id] = (now, .28, false);
                    var kind = swing.thrust ? Motion.Punch : Motion.Slash;
                    float charge = motions.TryGetValue(owner.id, out var aim) ? aim.Charge(now) : 0;
                    motions[owner.id] = new AttackMotion(kind, Face(owner.id, swing.angle), now, charge);
                }
                if (swing.thrust) continue;
                float age = (next.tick - swing.tick) * room.rules.tickMs / 1000f;
                if (swing.force > 0)
                    forceCombos.Add((swing, now - age));
                else if (age < SlashSeconds)
                    slashes.Add((new Vector2(swing.x, swing.y), swing.angle, now - age, swing.reach, swing.strong));
            }

            foreach (var cue in next.cues)
                if (cue.kind == "TU3Burst" && cue.start > state.tick && cue.start <= next.tick &&
                    fighters.ContainsKey(cue.owner))
                    attackPoses[cue.owner] = (now, .25, false);

            // Keep the two ticks separate. Healing cannot cancel the weight of an actual hit.
            contacts.Clear();
            foreach (var hit in next.hits)
            {
                if (hit.damage <= 0 || hit.tick < next.tick-1 || hit.tick <= state.tick) continue;
                var key = (hit.tick, hit.to);
                bool mixed = contacts.TryGetValue(key, out var prior) && prior.attacker != hit.from;
                contacts[key] = (mixed ? 0 : hit.from, prior.damage + hit.damage);
            }
            if (next.feedback != null)
                foreach (var cue in next.feedback)
                    if (cue.tick > state.tick && cue.tick >= next.tick - 1 && cue.tick <= next.tick)
                        AddAccent(cue, next, now);

            CollectDamage(next, now);

            int elapsedTicks = next.tick - state.tick;
            travelUntil = now + .18;
            // Older bits describe the preceding tick. Never replay it on overlapping snapshots.
            foreach (var previous in state.players)
            {
                if (!fighters.TryGetValue(previous.id, out var p)) continue;
                if (next.phase != "battle" || p.hp <= 0 || p.stunUntil > next.tick ||
                    (p.hidden && p.augment != "tang") || blinking.Contains(p.id))
                    attackPoses.Remove(p.id);
                else if ((p.actionMask & (next.tick - state.tick > 1 ? 3 : 1)) != 0 && next.tick > state.tick)
                {
                    bool repeat = p.actionMask == 3 && next.tick - state.tick > 1;
                    attackPoses[p.id] = (now, repeat ? .30 : p.augment == "tang" ? .25 : .28, repeat);
                }
                else if (p.cut != null && p.cut.tick > state.tick && p.cut.tick <= next.tick)
                {
                    attackPoses[p.id] = (now, p.cut.ticks * room.rules.tickMs / 1000.0, false);
                    if (p.cut.right) facingRight.Add(p.id);
                    else facingRight.Remove(p.id);
                }
                else if (p.augment == "hwasan" && p.mode == "evade" && previous.mode != "evade") attackPoses.Remove(p.id);

                bool pushed = (p.knockback & (elapsedTicks > 1 ? 3 : 1)) != 0;
                double hold = 0;
                int older = next.tick - state.tick > 1 ? p.impact >> 2 : 0;
                int current = p.impact & 3;
                int first = older != 0 ? older : current;
                if (first == 0 && previous.hp > p.hp) first = 2;
                if (first != 0)
                {
                    int second = older != 0 ? current : 0;
                    int tick = older != 0 ? next.tick-1 : next.tick;
                    contacts.TryGetValue((tick, p.id), out var a);
                    contacts.TryGetValue((next.tick, p.id), out var b);
                    impacts[p.id] = new Impact(previous, first, second, now, room.rules.tickMs / 1000.0,
                        a.damage > 0 ? a.damage : previous.hp - p.hp, b.damage,
                        pushed ? Vector2.zero : Push(p, a.attacker, first),
                        pushed ? Vector2.zero : Push(p, b.attacker, second));
                    hold = impacts[p.id].Hold;
                }

                if (landings.Contains(p.id) || blinking.Contains(p.id) || p.hp <= 0)
                    travel.Remove(p.id);
                else if (elapsedTicks > 0)
                {
                    var delta = new Vector2(p.x - previous.x, p.y - previous.y);
                    var inertia = elapsedTicks <= 2 && travel.TryGetValue(p.id, out var old)
                        ? old.Weight(now) : Vector2.zero;
                    float speed = elapsedTicks <= 2 && next.phase == "battle" ? room.rules.speed * elapsedTicks : 0;
                    travel[p.id] = new Travel(Position(previous), delta, inertia, speed, pushed, now, hold);
                }

                if (next.phase != "battle" || p.hp <= 0 || p.hidden || p.mode == "evade" ||
                    p.stunUntil > next.tick || (impacts.TryGetValue(p.id, out var hit) && !hit.Finished(now)))
                {
                    motions.Remove(p.id);
                    continue;
                }
                if (p.aim >= 0 && previous.aim < 0)
                    motions[p.id] = new AttackMotion(Motion.Aim, Face(p.id, p.aim), now);
                else if (p.spraying && !previous.spraying)
                    motions[p.id] = new AttackMotion(Motion.Spray, Vector2.zero, now);
                else if (p.aim < 0 && motions.TryGetValue(p.id, out var motion) && motion.kind == Motion.Aim)
                    motions.Remove(p.id);
            }
        }

        // Higher entries win when a crowd produces more contacts than can be read.
        // Keep numbers independent of the much shorter sparks and their display cap.
        const double DamageSeconds = .75;
        readonly List<(int target, Vector2 point, string label, Color color, int lane, double start, int tick, int size, bool featured)> damageLabels = new();

        void AddDamageLabel(int target, Vector2 point, string label, Color color, double now, int tick, bool featured, int size = 19)
        {
            int lane = 0;
            foreach (var prior in damageLabels)
            {
                if (prior.target != target) continue;
                if (prior.tick == tick && prior.label == label && (label is "MISS" or "BLOCK")) return;
                lane = (prior.lane + 1) % 4;
            }
            if (damageLabels.Count >= 32)
            {
                int slot = damageLabels.FindIndex(item => !item.featured);
                if (slot < 0 && !featured) return;
                damageLabels.RemoveAt(Math.Max(0, slot));
            }
            damageLabels.Add((target, point, label, color, lane, now, tick, size, featured));
        }

        readonly Dictionary<(int tick, int owner, int target), (int loss, int logged, bool strong, bool poison, Vector2 point)> damageGroups = new();

        void CollectDamage(BattleState next, double now)
        {
            damageGroups.Clear();
            var focus = next.broadcast?.focus;
            bool Featured(int id, int target) => id == focus?.id || target == focus?.id;
            foreach (var parry in next.cues)
                if (parry.kind == "H07Parry" && parry.start > state.tick && parry.start >= next.tick - 1 &&
                    parry.start <= next.tick && fighters.TryGetValue(parry.owner, out var defender))
                    AddDamageLabel(parry.owner, ArenaPoint(defender.x, defender.y), "BLOCK", Blue, now, parry.start,
                        Featured(parry.owner, parry.owner));
            foreach (var cue in next.feedback ?? Array.Empty<CombatFeedback>())
            {
                if (cue.tick <= state.tick || cue.tick < next.tick - 1 || cue.tick > next.tick ||
                    cue.target == 0) continue;
                if (cue.kind is "evade" or "T14")
                    AddDamageLabel(cue.target, ArenaPoint(cue.x, cue.y), "MISS", Mint, now, cue.tick, Featured(cue.owner, cue.target));
                if (cue.value <= 0) continue;
                if (cue.kind is "heal" or "S10" or "SU2" or "T12")
                {
                    bool featured = Featured(cue.owner, cue.target);
                    if (featured || next.alive <= DetailLimit)
                        AddDamageLabel(cue.target, ArenaPoint(cue.x, cue.y), $"+{cue.value}", Mint, now, cue.tick, featured);
                    continue;
                }
                if (cue.kind is not ("hit" or "H01" or "H03" or "H04" or "H06" or "H09" or "H10" or "H13" or "H14"
                    or "HU1" or "HU2" or "HU3" or "S04" or "S11" or "SU1"
                    or "poison" or "T04" or "T05" or "TU3")) continue;
                var key = (cue.tick, cue.owner, cue.target);
                damageGroups.TryGetValue(key, out var group);
                group.loss += cue.value;
                group.strong |= cue.kind is "H04" or "H09" or "HU1" or "HU2" or "HU3" or "SU1" or "TU3";
                group.poison |= cue.kind is "poison" or "T04" or "T05";
                group.point = ArenaPoint(cue.x, cue.y);
                damageGroups[key] = group;
            }
            foreach (var hit in next.hits)
            {
                if (hit.tick <= state.tick || hit.tick < next.tick - 1 || hit.tick > next.tick) continue;
                if (hit.damage == 0)
                {
                    if (fighters.TryGetValue(hit.to, out var defended))
                        AddDamageLabel(hit.to, ArenaPoint(defended.x, defended.y), hit.Result, hit.miss ? Mint : Blue, now, hit.tick,
                            Featured(hit.from, hit.to));
                    continue;
                }
                var key = (hit.tick, hit.from, hit.to);
                damageGroups.TryGetValue(key, out var group);
                if (group.loss == 0)
                {
                    if (!fighters.TryGetValue(hit.to, out var victim)) continue;
                    group.point = ArenaPoint(victim.x, victim.y);
                }
                group.logged += hit.damage;
                damageGroups[key] = group;
            }
            foreach (var pair in damageGroups)
            {
                var group = pair.Value;
                int amount = Math.Max(group.loss, group.logged);
                bool big = group.strong || amount >= 20;
                bool featured = Featured(pair.Key.owner, pair.Key.target);
                if (!big && next.alive > DetailLimit && !featured) continue;
                var color = group.poison ? Venom : big ? Gold : Color.white;
                AddDamageLabel(pair.Key.target, group.point, $"−{amount}", color, now, pair.Key.tick, featured, big ? 22 : 18);
            }
        }

        void DrawDamage(bool dense)
        {
            double now = Time.unscaledTimeAsDouble;
            foreach (var item in damageLabels)
            {
                float t = Mathf.Clamp01((float)((now - item.start) / DamageSeconds));
                var point = new Vector2(68,215) + ActorPoint(item.target, dense, Project(item.point));
                if (!ArenaRect.Contains(point)) continue;
                bool defended = item.label is "MISS" or "BLOCK";
                bool quiet = dense && !item.featured;
                float offset = Mathf.Max(bodyRadius + 12, defended ? 50 : 29);
                float x = Mathf.Clamp(point.x + (item.lane % 2 == 0 ? offset : -offset), 129, 967);
                float gap = bodyRadius + 48 + 28*(item.lane/2);
                bool below = item.label.StartsWith("+", StringComparison.Ordinal) ? point.y + gap + 24 < 780 : point.y < 215 + gap + 34;
                float y = Mathf.Clamp(point.y + (below ? gap+24 : -gap) - 34*t*(2-t), 215, 767);
                int size = quiet ? 14 : Mathf.RoundToInt(item.size + 6*Mathf.Max(0, 1-5*t));
                float alpha = Mathf.Clamp01((1-t)*2.5f);
                var color = item.color;
                color.a = alpha;
                var edge = Edge;
                edge.a = alpha;
                Label(x-60, y+2, 122, item.label, size, edge, TextAnchor.MiddleCenter);
                if (!quiet) Label(x-62, y-1, 122, item.label, size, edge, TextAnchor.MiddleCenter);
                Label(x-61, y, 122, item.label, size, color, TextAnchor.MiddleCenter);
            }
        }

        enum Accent { None, Step, Contact, Heal, Ward, Cut, Punch, Transfer, Burst, Ultimate, Kill }

        static double Lifetime(Accent accent) => accent switch
        {
            Accent.Contact or Accent.Cut or Accent.Punch or Accent.Ultimate => .21,
            Accent.Kill => .42,
            _ => .28
        };

        static int Layer(Accent accent) => accent switch
        {
            Accent.Kill => 2,
            Accent.Transfer => 3,
            Accent.Contact or Accent.Cut or Accent.Punch or Accent.Burst or Accent.Ultimate => 1,
            _ => 0
        };

        void AddAccent(CombatFeedback cue, BattleState next, double now)
        {
            if (cue.target == 0) return;
            var accent = cue.kind switch
            {
                "kill" => Accent.Kill,
                "HU1" or "HU2" or "HU3" => Accent.Ultimate,
                "poison" or "T04" or "T05" or "TU3" => Accent.Burst,
                "H01" or "H03" or "H04" or "H06" or "H09" or "H10" or "H13" or "H14" => Accent.Cut,
                "S04" or "S11" or "SU1" => Accent.Punch,
                "S07" or "guard" or "charge" or "T09" or "T14" or "evade" => Accent.Ward,
                "heal" or "S10" or "SU2" or "T12" => Accent.Heal,
                "T06" or "T08" => Accent.Transfer,
                "H08" or "H15" or "S01" or "S02" or "S03" or "S14" or "T13" => Accent.Step,
                "hit" when cue.value >= 16 || next.alive <= DetailLimit || next.broadcast?.focus?.id == cue.owner => Accent.Contact,
                _ => Accent.None
            };
            if (accent == Accent.None) return;
            if (Layer(accent) == 1 && cue.value <= 0) return;
            int cap = next.alive > DetailLimit ? 16 : 32;
            int slot = -1, weakest = int.MaxValue;
            int? subject = next.broadcast?.focus?.id;
            int Rank(CombatFeedback e, Accent a) => (e.owner == subject || e.target == subject ? 32 : 0) + (int)a;
            bool echo = cue.kind == "H10";
            for (int i = 0; i < accents.Count; i++)
            {
                var old = accents[i];
                if (old.cue.tick == cue.tick && old.cue.target == cue.target && old.cue.owner == cue.owner &&
                    (Layer(accent) == 1 && Layer(old.accent) == 1 || old.cue.kind == cue.kind))
                {
                    // Keep one impact per attacker/target and give the charged blade precedence.
                    if (old.accent == Accent.Cut && accent == Accent.Cut)
                    {
                        echo |= old.echo;
                        if (old.cue.kind is "H09" or "H04" || cue.kind == "H10") cue = old.cue;
                    }
                    else if ((int)old.accent > (int)accent) return;
                    slot = i;
                    break;
                }
                if (accents.Count < cap) continue;
                int rank = Rank(old.cue, old.accent);
                if (rank < weakest || rank == weakest && old.start < accents[slot].start)
                {
                    weakest = rank;
                    slot = i;
                }
            }
            if (slot >= 0 && Rank(accents[slot].cue, accents[slot].accent) > Rank(cue, accent)) return;
            // The later hit in a two-tick packet follows the first sprite flash.
            if (cue.tick == next.tick && next.tick - state.tick > 1 &&
                fighters.TryGetValue(cue.target, out var p) && p.impact >> 2 != 0 && (p.impact & 3) != 0)
                now += room.rules.tickMs * .001;
            if (slot < 0) accents.Add((cue, accent, now, echo));
            else accents[slot] = (cue, accent, now, echo);
        }

        Vector2 ActorPoint(int id, bool dense, Vector2 fallback)
        {
            if (dense && markers.TryGetValue(id, out var point)) return point - new Vector2(68,215);
            return fighters.TryGetValue(id, out var p) && p.hp > 0 ? Project(Position(p)) : fallback;
        }

        static void Spark(Vector2 point, int size, Color color)
        {
            float x = Mathf.Round(point.x - size*.5f), y = Mathf.Round(point.y - size*.5f);
            Box(x-1, y-1, size+2, size+2, Edge);
            Box(x, y, size, size, color);
        }

        static void DrawTrail(Vector2 from, Vector2 to, float t, Color color, float width, float pad = 0)
        {
            var delta = to - from;
            float length = delta.magnitude;
            if (length <= 2*pad + 1) return;
            float span = length - 2*pad;
            float tail = pad + t*t*span;
            float extent = pad + Mathf.Min(1,t*2.7f)*span - tail;
            var saved = GUI.matrix;
            GUIUtility.RotateAroundPivot(Mathf.Atan2(delta.y,delta.x)*Mathf.Rad2Deg, from);
            var edge = Edge;
            edge.a = color.a;
            Box(from.x + tail, from.y - width/2 - 1, extent, width+2, edge);
            Box(from.x + tail, from.y - width/2, extent, width, color);
            GUI.matrix = saved;
        }

        void DrawAccents(bool dense)
        {
            if (accents.Count == 0) return;
            double now = Time.unscaledTimeAsDouble;
            GUI.BeginGroup(new Rect(68, 215, 960, 600));
            var saved = GUI.matrix;
            foreach (var (cue, accent, start, echo) in accents)
            {
                float t = (float)((now - start) / Lifetime(accent));
                if (t < 0 || t >= 1) continue;
                // Locations survive death. For packed fighters align the flash with the displayed body.
                var at = Project(ArenaPoint(cue.x, cue.y));
                var center = accent == Accent.Kill ? at : ActorPoint(cue.target, dense, at);
                var source = ActorPoint(cue.owner, dense, at);
                bool quiet = dense && cue.owner != feature?.id && cue.target != feature?.id;
                bool poison = cue.kind is "poison" or "T04" or "T05";
                bool charged = cue.kind is "H04" or "H09";
                bool contact = Layer(accent) == 1;
                bool fistHit = accent == Accent.Punch ||
                    (accent == Accent.Contact && fighters.TryGetValue(cue.owner, out var monk) && monk.augment == "shaolin");
                var color = accent switch
                {
                    Accent.Kill or Accent.Punch => Amber,
                    Accent.Burst when poison => Venom,
                    Accent.Heal or Accent.Burst or Accent.Transfer => JadeWind,
                    Accent.Cut when charged => ContactLight,
                    Accent.Cut or Accent.Ultimate => Coral,
                    Accent.Contact => fistHit ? Amber : Coral,
                    Accent.Ward when cue.kind is "guard" or "T14" or "evade" => Blue,
                    _ => cue.kind[0] == 'T' ? JadeWind : cue.kind[0] == 'H' ? Coral : Amber
                };
                color.a = (1 - t*t) * (quiet ? .38f : 1);
                if (cue.kind is "HU3" or "H01" or "H13") DrawTrail(source, center, t, color, quiet ? 1 : 2, bodyRadius*.8f);
                switch (accent)
                {
                    case Accent.Transfer:
                        // T06 starts at the bursting victim. T08 returns to the attacker.
                        if (!fighters.TryGetValue(cue.target, out var recipient) || recipient.hp <= 0) break;
                        DrawTrail(cue.kind == "T06" ? at : source, center, t, color, quiet ? 1 : 2.5f, bodyRadius*.5f);
                        if (t >= .37f) Disc(center, bodyRadius*(.9f+.22f*t), color, quiet ? 1 : 2);
                        break;
                    case Accent.Step:
                        DrawTrail(at, center, t, color, quiet ? 1 : 2);
                        break;
                    case Accent.Heal:
                        var plus = center + new Vector2(bodyRadius*.8f, 4 - 13*t);
                        Box(plus.x - 5, plus.y - 1.5f, 10, 3, color);
                        Box(plus.x - 1.5f, plus.y - 5, 3, 10, color);
                        break;
                    case Accent.Ward:
                        Disc(center, bodyRadius * (cue.kind == "T09" ? 1.35f-.45f*t : .9f+.35f*t), color, quiet ? 1 : 2);
                        break;
                    case Accent.Cut:
                    case Accent.Ultimate:
                    case Accent.Kill:
                        bool end = accent == Accent.Kill;
                        float length = (accent == Accent.Ultimate || charged ? 1.55f : 1.05f) * bodyRadius * (1 - .4f*t);
                        GUIUtility.RotateAroundPivot(end ? 45 : ((cue.tick/4 & 1) == 0 ? -32 : 32), center);
                        Box(center.x - length, center.y - 1, length*2, charged ? 3 : quiet ? 1 : 2, color);
                        if (echo)
                        {
                            var pink = PlumRing;
                            pink.a = color.a;
                            Box(center.x - length, center.y + 4, length*2, 1.5f, pink);
                        }
                        if (end || accent == Accent.Ultimate)
                            Box(center.x - 1, center.y - length, 2, length*2, color);
                        GUI.matrix = saved;
                        if (end) Disc(center, 9 + 21*t, color, 2);
                        break;
                    case Accent.Burst:
                    case Accent.Punch:
                    case Accent.Contact:
                        float size = bodyRadius * (.8f + .55f*t) + Mathf.Min(cue.value/6f, 6);
                        if (fistHit)
                            DrawTrail(Vector2.MoveTowards(center, source, bodyRadius*1.7f), center, t, color, quiet ? 2 : 4);
                        else Disc(center, size, color, quiet ? 1 : cue.value >= 20 ? 3 : 2);
                        break;
                }
                if (!quiet && contact && now - start < .07 && cue.kind != "S11")
                {
                    var point = center + (poison ? Vector2.up*.68f : (source-center).normalized*.8f) * bodyRadius;
                    Spark(point, cue.value >= 20 || charged ? 5 : 3, poison ? new Color32(249,216,255,255) : ContactLight);
                }
            }
            GUI.EndGroup();
        }

        static float BladeProgress(double elapsed)
        {
            float t = Mathf.Clamp01((float)(elapsed / SlashSeconds));
            return t * (1.5f - .5f*t);
        }

        // The arena keeps its aspect ratio inside the fixed 960 x 600 panel.
        float ArenaScale => 960f / room.rules.width;
        Vector2 ArenaPoint(float x, float y) => new Vector2(x * ArenaScale, y * 600f / room.rules.height);
        Vector2 ScreenPoint(float x, float y) => new Vector2(68, 215) + ArenaPoint(x, y);
        Vector2 Origin(Swing s) => ArenaPoint(s.x, s.y);

        // Sheets are shared with the canvas client. Anchor at the graph's feet or shoulder,
        // and select a frame directly from the server clock so reconnects cannot retrigger it.
        static void SkillFrame(Texture2D sheet, int columns, int rows, int index, Vector2 center,
            float width, float pivotX, float pivotY, float angle, float opacity, bool mirror = false)
        {
            if (index < 0 || index >= columns * rows) return;
            var saved = GUI.matrix;
            if (angle != 0) GUIUtility.RotateAroundPivot(angle, center);
            if (mirror) GUIUtility.ScaleAroundPivot(new Vector2(-1, 1), center);
            float height = width * sheet.height * columns / (sheet.width * rows);
            var rect = new Rect(center.x - width * pivotX, center.y - height * pivotY, width, height);
            var uv = new Rect(index % columns / (float)columns, (rows - 1 - index / columns) / (float)rows,
                1f / columns, 1f / rows);
            GUI.color = new Color(1, 1, 1, opacity);
            GUI.DrawTextureWithTexCoords(rect, sheet, uv);
            GUI.color = Color.white;
            GUI.matrix = saved;
        }

        // The 22-unit stack and 36-unit combo graphs use the same center and face left.
        void DrawForceCombos(bool dense, float r)
        {
            foreach (var (blade, start) in forceCombos)
            {
                int i = (int)((Time.unscaledTimeAsDouble - start) * 30);
                if (i >= ForceFrames) continue;
                var center = dense && markers.TryGetValue(blade.from, out var mark)
                    ? mark : FighterPoint(blade.x, blade.y);
                bool right = Mathf.Abs(blade.angle) <= 90;
                SkillFrame(forceCombo, 11, 9, (blade.force-1)*ForceFrames+i, center, 7.2f*r, .5f, .5f,
                    right ? blade.angle : blade.angle+180, compact ? .82f : 1, right);
            }
        }

        float EffectGap(Fighter p) => BodyEffectGap(p) + (p.poisonStrong ? 48 : p.poisonStage > 0 ? 28 : 0);

        float BodyEffectGap(Fighter p)
        {
            foreach (var punch in specialPunches)
                if (punch.swing.quick && punch.swing.from == p.id) return 38;
            if (p.mountainMark > 0 || mountainBursts.ContainsKey(p.id)) return 24;
            if (p.force > 0 || qiLabels.Contains(p.id)) return 16;
            foreach (var combo in forceCombos)
                if (combo.blade.from == p.id) return 16;
            return 0;
        }

        // Five elevations from the supplied shader, followed by its Distance=0 trail.
        void DrawScent(bool dense, float radius, bool front)
        {
            foreach (var p in state.players)
            {
                if (p.scentTarget == 0 || (front ? p.scentAge >= 18 : !p.scentMoving) ||
                    !fighters.TryGetValue(p.scentTarget, out var target) ||
                    blinking.Contains(p.id) || blinking.Contains(target.id)) continue;
                if (dense && (!markers.ContainsKey(p.id) || !markers.ContainsKey(target.id))) continue;
                Vector2 a = dense ? markers[p.id] : FighterPoint(p);
                Vector2 b = dense ? markers[target.id] : FighterPoint(target);
                var delta = b - a;
                if (delta.sqrMagnitude < 1) continue;
                var feet = a + Vector2.up * (radius * .8f);
                float angle = Mathf.Atan2(delta.y, delta.x) * Mathf.Rad2Deg;
                if (!front)
                {
                    SkillFrame(p.fivePoisons ? strongScent : scentSheet, 9, 12, 94 + state.tick % 10, feet, radius * 6, .5f, .5f, angle, 1);
                    continue;
                }
                // Undo the graph's floor projection before choosing a direction.
                int elevation = Mathf.RoundToInt(Mathf.Atan2(-delta.y, .595f * Mathf.Abs(delta.x)) * 4 / Mathf.PI);
                float rad = elevation * Mathf.PI / 4;
                var axis = new Vector2(Mathf.Cos(rad) * Mathf.Sign(delta.x), -.595f * Mathf.Sin(rad));
                float width = delta.magnitude * 48 / (14 * axis.magnitude);
                SkillFrame(p.fivePoisons ? strongScent : scentSheet, 9, 12, (2 + elevation) * 18 + p.scentAge, feet, width,
                    .5f, .5f, angle - Mathf.Atan2(axis.y, axis.x) * Mathf.Rad2Deg, 1, delta.x < 0);
            }
        }

        void DrawBodyEffects(bool dense, bool front)
        {
            if (front) qiLabels.Clear();
            float elapsed = (float)(Time.unscaledTimeAsDouble - receivedAt);
            float r = bodyRadius;
            foreach (var cue in state.cues)
            {
                bool draw = cue.kind switch
                {
                    "H07" or "H14" => true,
                    "S09" => !front,
                    "H08" or "S09Eye" or "S12" or "H07Parry" or "H12" or "H12Hit" or "S07" or "S07Hit" => front,
                    _ => false
                };
                if (!draw) continue;
                if (blinking.Contains(cue.owner) || !fighters.TryGetValue(cue.owner, out var owner)) continue;
                if (owner.hp <= 0 && cue.kind != "H12Hit") continue;
                // A lethal overflow removes the crowd marker before the break finishes.
                var center = dense && markers.TryGetValue(cue.owner, out var marker)
                    ? marker : FighterPoint(owner);
                float age = (state.tick - cue.start) * room.rules.tickMs * .001f + elapsed;
                int i = (int)(age * 30);
                if (cue.kind == "H08")
                {
                    if (age < .8f) Disc(center, r * 1.22f, PlumRing, 2);
                    continue;
                }
                if (cue.kind is "S09" or "S09Eye")
                {
                    bool eye = cue.kind == "S09Eye";
                    if (i >= 60) continue;
                    if (eye) qiLabels.Add(cue.owner);
                    else Disc(center, 90 * ArenaScale * boardZoom, compact ? new Color32(255, 211, 128, 89) : Gold, 3);
                    SkillFrame(weight, 12, 8, eye ? 60 + i * 36 / 60 : i, center, 6.75f*r, .5f, .5f, 0, 1);
                    continue;
                }
                if (cue.kind == "S12")
                {
                    if (i < 90) DrawBodySheet(owner, center, r, guarding, (cue.guards-1)*90+i);
                    continue;
                }
                if (cue.kind == "H12")
                {
                    // One 86-frame timeline per blossom count, including the petal fade.
                    if (i >= 86) continue;
                    qiLabels.Add(cue.owner);
                    SkillFrame(qiGuard, 27, 26, (cue.guards-1)*86+i, center, 5*r, .5f, .5f, 0, 1);
                    continue;
                }
                if (cue.kind == "H12Hit")
                {
                    // The second half of the sheet bursts when the last point is absorbed.
                    if (i >= 24) continue;
                    qiLabels.Add(cue.owner);
                    SkillFrame(qiGuardHit, 8, 6, cue.guards > 0 ? i : 24+i, center,
                        5.4f*r, .5f, .5f, cue.angle+180, cue.guards > 0 ? .68f : 1);
                    continue;
                }
                if (cue.kind == "S07" || cue.kind == "S07Hit")
                {
                    bool hit = cue.kind == "S07Hit";
                    if (i < (hit ? 31 : 41))
                        DrawBodySheet(owner, center, r, diamondBody, hit ? 41+i : i);
                    continue;
                }
                if (cue.kind == "H14")
                {
                    if (!front && age < SlashSeconds)
                    {
                        int frames = attack.width / attack.height;
                        int blade = (int)(BladeProgress(age) * frames);
                        float size = (owner.reach > 0 ? owner.reach : 72) * ArenaScale * boardZoom * 160 / 46;
                        SkillFrame(attack, frames, 1, blade, center, size, .5f, .5f, 0, .85f);
                        SkillFrame(attack, frames, 1, blade, center, size, .5f, .5f, 180, .85f);
                    }
                    SkillFrame(front ? whirlFront : whirlBack, 6, 5, i, center, 6*r, .5f, .5f, 0, Mathf.Lerp(1, .42f, age),
                        facingRight.Contains(cue.owner));
                    continue;
                }
                if (cue.kind == "H07Parry")
                {
                    // The captured burst faces left and meets the attack at the veil's edge.
                    bool final = cue.guards == 0;
                    float strength = final || !dense ? 1 : .62f;
                    SkillFrame(parry, 6, 4, i, center, 2.4f*r, 1.05f, .5f, cue.angle + 180, strength);
                    if (cue.start > firstVisibleTick && age < .075f)
                    {
                        float angle = cue.angle * Mathf.Deg2Rad;
                        Spark(center + new Vector2(Mathf.Cos(angle), Mathf.Sin(angle)) * r, final ? 6 : 3, ContactLight);
                    }
                    continue;
                }
                if (i >= 64) continue;
                // 64 frames without blossoms, then 40 per remaining guard count.
                if (cue.guards > 0 && i < 40) i += 64 + 40 * (cue.guards - 1);
                SkillFrame(front ? veilFront : veilBack, 16, 12, i, center, 4.4f*r, .5f, .5f, 0, cue.guards > 0 ? .95f : .5f);
            }
        }

        // Match the body pose and foot pivot during hit stop and recoil.
        void DrawBodySheet(Fighter owner, Vector2 center, float radius, Texture2D sheet, int frame)
        {
            double now = Time.unscaledTimeAsDouble;
            var pose = owner;
            var scale = Vector2.one;
            var offset = Vector2.zero;
            float lean = 0;
            if (impacts.TryGetValue(owner.id, out var impact) && !impact.Finished(now))
            {
                pose = impact.Pose(owner, now);
                scale = impact.Sample(now, out _, out offset);
            }
            else if (motions.TryGetValue(owner.id, out var motion))
                motion.Apply(now, ref scale, ref offset, ref lean);
            else ApplyStride(owner, ref scale, ref lean);
            int stride = sheet == guarding ? 360 : 72;
            int index = (owner.hair * 6 + pose.walkFrame) * stride + frame;
            var saved = GUI.matrix;
            var foot = center + Vector2.up * (.875f * radius);
            GUIUtility.RotateAroundPivot(lean, foot + offset);
            GUIUtility.ScaleAroundPivot(scale, foot + offset);
            int columns = sheet == guarding ? 90 : 36;
            int rows = sheet == guarding ? 72 : 36;
            float width = radius * (sheet == guarding ? 4.5f : 66f/16);
            SkillFrame(sheet, columns, rows, index, center + offset, width,
                .5f, .5f, 0, sheet == diamondBody && owner.hidden ? .45f : 1, facingRight.Contains(owner.id));
            GUI.matrix = saved;
        }

        void DrawAfterimages(float radius)
        {
            // 34px padded pose, 11.5 units high inside the graph's 18-unit square.
            float size = radius * 34 / 16 * 18 / 11.5f;
            double elapsed = Time.unscaledTimeAsDouble - receivedAt;
            foreach (var image in afterimages)
            {
                double age = (state.tick - (image.until - 16)) * room.rules.tickMs + elapsed * 1000;
                if (age < 0 || age >= 1650) continue;
                int index = (image.hair * 6 + image.walkFrame) * 50 + (int)(age * .03);
                float fade = Mathf.Lerp(1, .32f, Mathf.InverseLerp(800, 1050, (float)age));
                SkillFrame(plumAfterimage, 50, 24, index, ScreenPoint(image.x, image.y), size, .5f, .5f, 0,
                    fade * (compact ? .58f : 1), image.right);
            }
        }

        // Same 30 fps atlas as the phone: four 64-frame cuts and two 72-frame blossom layers.
        void DrawPlumBlinks(bool dense, bool front)
        {
            if (plumBlinks.Count == 0) return;
            float elapsed = (float)(Time.unscaledTimeAsDouble - receivedAt);
            float zoom = boardZoom;
            Vector2 offset = boardOffset;
            GUI.BeginGroup(new Rect(68, 215, 960, 600));
            foreach (var cast in plumBlinks)
            {
                float age = state.tick - cast.start + elapsed * 1000 / room.rules.tickMs;
                if (age < 0 || age >= 60) continue;
                float opacity = SkillOpacity(cast.owner) * Mathf.Min(1, (60-age)/6);
                if (front && cast.cuts != null) foreach (var cut in cast.cuts)
                {
                    int i = Mathf.FloorToInt((age-1-3*cut.id) * room.rules.tickMs * .03f);
                    if (i < 0 || i >= 64) continue;
                    // Resolve the marker once so movement and later packing cannot drag the ink.
                    var key = (cast.owner, cut.id);
                    if (!plumAnchors.TryGetValue(key, out var anchor))
                    {
                        anchor = dense && markers.TryGetValue(cut.target, out var mark)
                            ? (mark-new Vector2(68,215)-offset)/zoom : ArenaPoint(cut.x,cut.y);
                        plumAnchors[key] = anchor;
                    }
                    SkillFrame(skillPlumBlink, 20, 20, cut.id*64+i, anchor*zoom+offset,
                        176*ArenaScale*zoom, .5f, .5f, 0, opacity);
                }
                int bloom = Mathf.FloorToInt(((age-12) * room.rules.tickMs - 30) * .03f);
                if (cast.kind == "HU3Bloom" && bloom >= 0 && bloom < 72)
                    SkillFrame(skillPlumBlink, 20, 20, (front ? 328 : 256)+bloom,
                        ArenaPoint(cast.x,cast.y)*zoom+offset, 176*ArenaScale*zoom, .5f, .5f, 0, opacity*.52f);
            }
            GUI.EndGroup();
        }

        bool HasSpecialPunch(int id)
        {
            foreach (var punch in specialPunches)
                if (punch.swing.from == id) return true;
            return false;
        }

        // The first six frames of HU3 contain only the white cut, tilted 10 degrees.
        void DrawSwordRays(Hazard cue, Vector2 at, float age, float opacity)
        {
            if (age < 0 || age >= .2f) return;
            int count = Mathf.Max(1, cue.guards);
            float length = Mathf.Max(24, cue.radius) * ArenaScale;
            var target = at + Direction(cue.angle) * (cue.radius * ArenaScale);
            for (int i = 0; i < count; i++)
            {
                float angle = cue.angle + (i - (count-1)*.5f) * 8;
                var midpoint = target - Direction(angle) * (length * .5f);
                SkillFrame(skillPlumBlink, 20, 20, (int)(age * 30), midpoint,
                    length * 176 / 146, .5f, .5f, angle + 10, opacity * Mathf.Lerp(1, .28f, age/.2f));
            }

            static Vector2 Direction(float degrees) =>
                new Vector2(Mathf.Cos(degrees * Mathf.Deg2Rad), Mathf.Sin(degrees * Mathf.Deg2Rad));
        }

        // Use only the landing before any stones rise from the wall.
        void DrawShockwave(Vector2 at, float seconds, float radius, float opacity)
        {
            if (seconds >= 0 && seconds < .3f)
                SkillFrame(skillWall, 10, 6, (int)(seconds * 10), at, radius * ArenaScale / .29f,
                    .5f, 1 - 32f/84, 0, opacity);
        }

        float SkillOpacity(int owner)
        {
            if (owner == feature?.id) return 1;
            if (feature == null && owner == castId && motionTime - castStart < 1) return .95f;
            if (!compact) return .88f;
            return (state.cues?.Length ?? 0) > 8 ? .38f : .56f;
        }

        void DrawSkills()
        {
            float elapsed = (float)(Time.unscaledTimeAsDouble - receivedAt);
            GUI.BeginGroup(new Rect(68, 215, 960, 600));
            foreach (var fan in fanTails)
            {
                float t = (state.tick - fan.start) * room.rules.tickMs / 1000f + elapsed;
                if (t >= 1.2f && t < 2)
                    SkillFrame(skillFan, 8, 6, (int)(t * 24), ArenaPoint(fan.x, fan.y), 360 * ArenaScale, .5f, .68f, 0,
                        SkillOpacity(fan.owner) * Mathf.Lerp(.8f, .25f, (t-1.2f)/.8f));
            }
            foreach (var ink in inkSlashes)
            {
                int index = state.tick - ink.start + (int)(elapsed * 1000 / room.rules.tickMs);
                if (index < InkFrames)
                    SkillFrame(skillInk, 8, 10, index, ArenaPoint(ink.x, ink.y), 162 * ArenaScale / .82f, .1f, .5f, ink.angle,
                        SkillOpacity(ink.owner) * Mathf.Lerp(1, .4f, Mathf.InverseLerp(9, 14, index)));
            }
            if (state.walls != null) foreach (var wall in state.walls)
            {
                // Extend just the standing wall, preserving its nine-tick rise and collapse.
                float age = state.tick - (wall.until - 80) + elapsed * 1000 / room.rules.tickMs;
                int index = Mathf.FloorToInt(age < 9 ? age : age < 71 ? 9 + (age - 9) * 42 / 62 : age - 20);
                SkillFrame(skillWall, 10, 6, index, ArenaPoint(wall.x, wall.y), 72 * ArenaScale / .29f, .5f, 1 - 32f/84, 0,
                    SkillOpacity(wall.owner));
            }
            if (state.cues != null) foreach (var cue in state.cues)
            {
                float opacity = SkillOpacity(cue.owner);
                float t = (state.tick - cue.start) * room.rules.tickMs / 1000f + elapsed;
                var at = ArenaPoint(cue.x, cue.y);
                var center = fighters.TryGetValue(cue.owner, out var owner) ? Position(owner) : at;
                switch (cue.kind)
                {
                    case "H03":
                    case "H06":
                        DrawSwordRays(cue, at, t, opacity);
                        break;
                    case "S13":
                        DrawShockwave(at, t - .3f, 86.4f, opacity);
                        SkillFrame(lionRoar, 7, 5, (int)(t*30), at, 86.4f*ArenaScale*60/18.5f, .5f, .5f, 0, opacity);
                        break;
                    case "wallImpact":
                        if ((int)(t*30) < 13) SkillFrame(wallImpact, 13, 3, ((int)cue.angle+1)*13+(int)(t*30),
                            at, 108*ArenaScale, .5f, .5f, 0, 1);
                        break;
                    case "S11":
                        DrawShockwave(at, t, 36, opacity);
                        if (t < .9f) SkillFrame(wallPalm, 9, 9, ((int)cue.angle+1)*27+(int)(t*30),
                            at, 128*ArenaScale, .5f, .5f, 0, Mathf.Lerp(1, .48f, t/.9f));
                        if (cue.start > firstVisibleTick && t < .07f) Spark(at, 5, ContactLight);
                        break;
                    case "S15":
                        if ((int)(t*30) < 26) SkillFrame(step, 32, 30, cue.pose*53+(int)(t*30),
                            at, 7.5f*bodyRadius/boardZoom, .5f, .5f, 0, opacity * Mathf.Lerp(1, .32f, t/.8f), cue.right);
                        break;
                    case "rebound":
                        if (state.tick - cue.start >= 5) DrawShockwave(at, t - .25f, 86.4f, opacity);
                        // The graph's 44-unit square contains a radius of 19. Freeze at release.
                        SkillFrame(rebound, 5, 4, (int)(t * 30), state.tick - cue.start < 5 ? center : at,
                            86.4f * ArenaScale * 44 / 19, .5f, .5f, 0, opacity);
                        break;
                    case "HU2":
                        if (fighters.TryGetValue(cue.target, out var target))
                            SkillFrame(skillPlum, 6, 6, (int)(t * 30), Position(target), 128 * ArenaScale, .5f, .5f, 0, opacity);
                        break;
                    case "SU1":
                        if (t >= 2.5f && t < 3 && !HasSpecialPunch(cue.owner))
                            SkillFrame(skillFist, 12, 10, Mathf.Min(89, (int)(t * 30)), center, 240 * ArenaScale, .25f, .5f, cue.angle, opacity);
                        break;
                    case "SU1Finish":
                        // The last frame sequence is a fading afterimage, with no extra hit.
                        if (t < .7f)
                            SkillFrame(skillFist, 12, 10, 90 + (int)(t * 30), at, 204 * ArenaScale, .25f, .5f,
                                cue.angle, opacity * .6f * (1 - t / .7f));
                        break;
                    case "SU2":
                    case "TU2":
                        bool gold = cue.kind == "SU2";
                        float radius = bodyRadius / boardZoom;
                        if (owner != null && owner.hp > 0 && t < (gold ? 6 : 3))
                            SkillFrame(gold ? skillGold : skillMint, 12, gold ? 8 : 4, (int)(t * 16),
                                center + Vector2.up * radius, radius * 4, .5f, 53f/60, 0, opacity * Mathf.Lerp(1, .68f, t/.35f));
                        break;
                    case "TU1":
                        if (t < 1.2f) SkillFrame(skillFan, 8, 6, (int)(t * 24), center, 360 * ArenaScale, .5f, .68f, 0, opacity);
                        break;
                    case "TU3":
                        if (t < .6f) SkillFrame(skillRain, 8, 8, (int)(t * 25), center, 360 * ArenaScale, .5f, .68f, 0,
                            opacity * Mathf.Lerp(.52f, .9f, t/.6f));
                        break;
                    case "TU3Burst":
                        if (t < 1.95f) SkillFrame(skillRain, 8, 8, 15 + (int)(t * 24), at, 360 * ArenaScale, .5f, .68f, 0,
                            opacity * Mathf.Lerp(1, .43f, Mathf.InverseLerp(.07f, .32f, t)));
                        break;
                }
            }
            GUI.EndGroup();
        }

        // The supplied graph faces left. Cell coordinates are measured from its right edge.
        void DrawThrust(Swing swing, float age, bool crowded)
        {
            if (fist == null || age < 0 || age >= fist.travel + fist.fade) return;
            if (age == 0 && swing.reach <= 0) return;
            flurries.TryGetValue(swing.from, out var cue);
            // A pre-finish swing may still be present for eight ticks after release.
            if (cue?.kind == "SU1Finish" && swing.tick < cue.start) return;
            if (cue?.kind == "SU1" && swing.tick >= cue.start)
            {
                if (age == 0) return;
                float t = (swing.tick - cue.start + age) * room.rules.tickMs / 1000f;
                if (t < 2.5f)
                    SkillFrame(skillFist, 12, 10, (int)(t * 30), Origin(swing), (swing.reach > 0 ? swing.reach : 108) * ArenaScale / .44f,
                        .25f, .5f, swing.angle, crowded ? .65f : 1);
                return;
            }
            // Card punches resolve the entire strip at release. Only the non-card wave travels.
            float progress = swing.reach > 0 ? 1 : Mathf.Min(1f, age / fist.travel);
            int index = Mathf.Max(0, (int)((age - fist.travel) * 16 / fist.fade));
            var origin = Origin(swing);
            float length = (swing.reach > 0 ? swing.reach : fist.reach) * progress * ArenaScale;
            float height = (swing.width > 0 ? swing.width : fist.width) * 128f / 90f * 600f / room.rules.height;
            GUIUtility.RotateAroundPivot(swing.angle + 180f, origin);
            float tail = Mathf.Lerp(1, .38f, Mathf.InverseLerp(fist.travel, fist.travel + fist.fade, age));
            GUI.color = new Color(1f, 1f, 1f, tail * (crowded && swing.from != feature?.id ? .65f : 1));
            var uv = new Rect((index % 4 + 3f / 224f) / 4f, (3 - index / 4) / 4f, 219f / 896f, .25f);
            GUI.DrawTextureWithTexCoords(new Rect(origin.x - length, origin.y - height / 2, length, height), thrust, uv);
            GUI.color = Color.white;
        }

        void DrawSwings(bool crowded)
        {
            double now = Time.unscaledTimeAsDouble;
            float radius = room.rules.reach * ArenaScale;
            // Both sheets have a blade radius of 46 pixels in a 160 px cell.
            const float cellToReach = 160f / 46f;
            float size = radius * cellToReach;
            int frames = attack.width / attack.height;
            Rect Blade(Vector2 center) => new Rect(center.x - size / 2, center.y - size / 2, size, size);
            GUI.BeginGroup(new Rect(68, 215, 960, 600));
            var matrix = GUI.matrix;
            foreach (var (s, start) in specialPunches)
            {
                if (flurries.TryGetValue(s.from, out var finish) && finish.kind == "SU1Finish" && s.tick < finish.start) continue;
                int index = (int)((now - start) * 30);
                // Left-facing palm, shoulder at x=184, contact 144 pixels from the shoulder.
                var source = s.quick && fighters.TryGetValue(s.from, out var actor) ? Position(actor) : Origin(s);
                var origin = state.alive > DetailLimit && state.phase == "battle" && markers.TryGetValue(s.from, out var mark)
                    ? (mark - new Vector2(68, 215) - boardOffset) / boardZoom : source;
                if (s.quick)
                {
                    bool right = Mathf.Abs(s.angle) < 90;
                    if (quickFist && index < 13)
                        SkillFrame(quickFist, 5, 3, index, origin, 168 * ArenaScale, 100f/168, 96f/144,
                            right ? s.angle : s.angle + 180, crowded ? .75f : 1, right);
                    continue;
                }
                SkillFrame(hundredStep, 5, 3, index, origin, s.pull * ArenaScale * 200 / 144,
                    184f/200, .5f, s.angle + 180, crowded ? .75f : 1);
            }
            foreach (var swing in state.swings)
            {
                if (swing.pull > 0 || (swing.quick && quickFist)) continue;
                if (swing.thrust)
                {
                    float age = state.tick - swing.tick + (float)((now - receivedAt) * 1000 / room.rules.tickMs);
                    DrawThrust(swing, age, crowded);
                    GUI.matrix = matrix;
                    continue;
                }
                double remaining = (swing.tick - state.tick) * room.rules.tickMs / 1000.0;
                if (now - receivedAt >= remaining) continue;
                var origin = Origin(swing);
                var warning = new Color(1f, 0.73f, 0.35f, crowded ? 0.38f : 0.85f);
                // The two edges and the outer arc use the same bounds as the server.
                for (int side = -1; side <= 1; side += 2)
                {
                    float edge = swing.angle + side * room.rules.halfArc;
                    GUIUtility.RotateAroundPivot(edge, origin);
                    Box(origin.x, origin.y - 0.75f, radius, 1.5f, warning);
                    GUI.matrix = matrix;
                }
                GUIUtility.RotateAroundPivot(swing.angle, origin);
                GUI.color = warning;
                GUI.DrawTextureWithTexCoords(Blade(origin), attack, new Rect(3f / frames, 0, 1f / frames, 1));
                GUI.matrix = matrix;
                GUI.color = Color.white;
            }
            foreach (var slash in slashes)
            {
                float age = (float)(now - slash.start);
                float tail = Mathf.Lerp(1, .32f, Mathf.InverseLerp(.08f, (float)SlashSeconds, age));
                GUI.color = new Color(1, 1, 1, tail * (slash.strong ? 1 : crowded ? .48f : .82f));
                int index = (int)(BladeProgress(age) * frames);
                if (index >= frames) continue;
                size = (slash.reach > 0 ? slash.reach : room.rules.reach) * ArenaScale * cellToReach;
                var center = ArenaPoint(slash.center.x, slash.center.y);
                GUIUtility.RotateAroundPivot(slash.angle, center);
                GUI.DrawTextureWithTexCoords(Blade(center), slash.strong ? attackStrong : attack, new Rect(index / (float)frames, 0, 1f / frames, 1));
                GUI.matrix = matrix;
            }
            GUI.color = Color.white;
            GUI.EndGroup();
        }

        static void Box(float x, float y, float w, float h, Color color)
        {
            // Avoid changing global GUI state twice per bar in the crowded view.
            GUI.DrawTexture(new Rect(x, y, w, h), Texture2D.whiteTexture,
                ScaleMode.StretchToFill, true, 0, color, 0, 0);
        }

        void Label(float x, float y, float width, string value, int size, Color color,
                   TextAnchor align = TextAnchor.MiddleLeft)
        {
            text.fontSize = size;
            text.normal.textColor = color;
            text.alignment = align;
            GUI.Label(new Rect(x, y, width, size + 14), value, text);
        }

        static readonly Rect ArenaRect = new Rect(68, 215, 960, 600);

        // The 1440-wide content is centered on a 1600-wide landscape with 80px gutters.
        static Matrix4x4 ScreenTransform(int width, int height)
        {
            float scale = Mathf.Min(width / 1600f, height / 900f);
            return Matrix4x4.TRS(new Vector3((width - 1440 * scale) / 2, (height - 900 * scale) / 2, 0),
                Quaternion.identity, new Vector3(scale, scale, 1));
        }

        static Rect ReplayUV(int width, int height)
        {
            var transform = ScreenTransform(width, height);
            var topLeft = transform.MultiplyPoint3x4(ArenaRect.min);
            var bottomRight = transform.MultiplyPoint3x4(ArenaRect.max);
            // IMGUI starts at the top left, texture coordinates at the bottom left.
            return Rect.MinMaxRect(topLeft.x / width, 1 - bottomRight.y / height,
                bottomRight.x / width, 1 - topLeft.y / height);
        }

        void OnGUI()
        {
            if (Event.current.type != EventType.Repaint) return;
            text ??= new GUIStyle(GUI.skin.label) { font = font, fontStyle = FontStyle.Bold, richText = false };
            var saved = GUI.matrix;
            var previousColor = GUI.color;
            GUI.matrix = ScreenTransform(Screen.width, Screen.height);
            Box(-1440, -900, 4320, 2700, Navy);
            GUI.DrawTexture(new Rect(-80, 0, 1600, 900), landscape, ScaleMode.ScaleAndCrop);
            Box(-80, 0, 1600, 900, new Color32(255, 238, 201, 164));
            if (!connected || state == null || room == null)
            {
                Label(0, 390, 1440, "서버에 연결하는 중", 32, Vermilion, TextAnchor.MiddleCenter);
                Label(0, 450, 1440, "개발 PC에서 전투 서버를 실행하세요.", 21, Ink, TextAnchor.MiddleCenter);
            }
            else if (state.phase == "waiting" || state.phase == "countdown") DrawLobby();
            else if (state.phase == "zone") DrawZones();
            else DrawBattle();
            GUI.color = previousColor;
            GUI.matrix = saved;
        }

        void DrawLobby()
        {
            GUI.DrawTexture(new Rect(44, 8, 304, 132), logo, ScaleMode.ScaleToFit);
            bool counting = state.phase == "countdown";
            string total = state.required > 2 ? $"{state.count} / {state.required}" : state.count.ToString();
            Label(810, 63, 586, $"참가 확정  {total}명    ·    입력 중  {state.entering}명",
                24, Jade, TextAnchor.MiddleRight);
            GUI.DrawTexture(new Rect(44, 150, 1008, 700), lobbyPaper);
            Label(80, 178, 930, counting ? $"문파 선택 마감 {state.remaining}초" : "참가자 명단",
                36, counting ? Vermilion : Ink);
            string hint = counting ? "신규 참가 마감  ·  문파와 외형을 확인하세요." :
                !string.IsNullOrEmpty(state.notice) ? state.notice :
                state.count < state.required ? $"참가자가 {state.required}명 이상 모이면 진행자가 시작할 수 있습니다." :
                "모두 모이면 진행자가 PC 브라우저에서 게임 시작을 누릅니다.";
            Label(82, 240, 920, hint, 19, Ink);
            const int pageSize = 27;
            int pages = Mathf.Max(1, (state.roster.Length + pageSize - 1) / pageSize);
            int page = Mathf.FloorToInt(Time.unscaledTime / 4) % pages;
            if (pages > 1) Label(850, 190, 160, $"{page + 1} / {pages}", 18, Ink, TextAnchor.MiddleRight);
            if (state.roster.Length == 0)
                Label(68, 475, 960, state.bots > 0 ? $"봇 {state.bots}명 준비 완료" : "아직 참가자가 없습니다", 23, Ink, TextAnchor.MiddleCenter);
            for (int i = 0; i < pageSize && page * pageSize + i < state.roster.Length; i++)
            {
                var member = state.roster[page * pageSize + i];
                int x = 80 + (i % 3) * 316;
                int y = 302 + (i / 3) * 58;
                Box(x, y, 302, 48, new Color32(255, 250, 234, 190));
                Label(x + 14, y + 8, 274, member.nickname + (member.online ? "" : " · 자동"),
                    16, member.online ? Ink : Vermilion);
            }
            DrawInvite();
            GUI.DrawTexture(new Rect(1076, 652, 320, 198), lobbyPaper);
            Label(1076, 700, 320, $"관전 {state.spectators}명", 22, Jade, TextAnchor.MiddleCenter);
            Label(1076, 756, 320,
                state.bots > 0 ? $"봇 {state.bots}명 포함" : counting ? "문파와 외형을 확인하세요" : "휴대폰에서 문파와 외형을 선택하세요",
                17, Ink, TextAnchor.MiddleCenter);
        }

        void DrawInvite()
        {
            GUI.DrawTexture(new Rect(1076, 150, 320, 480), invitePaper);
            if (state.phase == "finished")
            {
                Label(1076, 302, 320, "경기 종료", 18, Jade, TextAnchor.MiddleCenter);
                Label(1076, 350, 320, $"{state.count}명 참가", 28, Vermilion, TextAnchor.MiddleCenter);
                Label(1076, 422, 320, "서버 창에서 N 입력 후 Enter", 16, Ink, TextAnchor.MiddleCenter);
                return;
            }
            GUI.DrawTexture(new Rect(1102, 195, 268, 268), qr, ScaleMode.ScaleToFit);
            bool internet = room.url.StartsWith("https://", StringComparison.Ordinal);
            if (internet)
            {
                Box(1224, 470, 24, 16, Vermilion);
                Box(1230, 467, 12, 4, Vermilion);
                Disc(new Vector2(1236, 478), 6, Color.white);
                Disc(new Vector2(1236, 478), 4, Vermilion);
            }
            string action = state.canJoin ? "참가하기" : "관전하기";
            Label(1076, 490, 320, internet ? "휴대폰으로 QR을 스캔하세요" : "이 PC에서 " + action,
                21, Vermilion, TextAnchor.MiddleCenter);
            Label(1076, 536, 320, state.canJoin ? "닉네임을 입력하면 자동 참가" : "휴대폰에서 생존자를 선택하세요",
                16, Ink, TextAnchor.MiddleCenter);
            if (state.phase == "battle")
                Label(1076, 575, 320, $"관전 {state.spectators}명", 16, Jade, TextAnchor.MiddleCenter);
        }

        void DrawLeader(float x, float y, string category, RoundLeader leader, string unit)
        {
            Box(x, y, 400, 56, Panel);
            Label(x + 14, y + 12, 74, category, 17, Mint);
            Label(x + 88, y + 12, 212, leader.nickname, 17, Color.white, TextAnchor.MiddleCenter);
            Label(x + 300, y + 12, 86, $"{leader.value:N0}{unit}", 17, Gold, TextAnchor.MiddleRight);
        }

        // Keep only the last second of the duel, in GPU memory. Never rewind
        // the feed, replay UpdateEffects or stall the next round for the recap.
        readonly RenderTexture[] duelFrames = new RenderTexture[10];
        readonly double[] captureTimes = new double[10];
        int recorded, writeIndex;
        double lastCapture = -1, endingAt = -1;

        void ClearReplay()
        {
            for (int i = 0; i < duelFrames.Length; i++)
            {
                if (duelFrames[i]) Destroy(duelFrames[i]);
                duelFrames[i] = null;
            }
            recorded = writeIndex = 0;
            lastCapture = endingAt = -1;
        }

        System.Collections.IEnumerator CaptureDuel()
        {
            var endOfFrame = new WaitForEndOfFrame();
            while (true)
            {
                yield return endOfFrame;
                if (!connected || state == null || Screen.width < 2 || Screen.height < 2) continue;
                double now = Time.unscaledTimeAsDouble;
                bool last = endingAt >= 0 && lastCapture < endingAt;
                if (!last && (state.phase != "battle" || state.alive != 2 || now - lastCapture < .09)) continue;
                int w = Screen.width, h = Screen.height;
                var uv = ReplayUV(w, h);
                var screen = RenderTexture.GetTemporary(w, h, 0, RenderTextureFormat.ARGB32);
                var previous = RenderTexture.active;
                try
                {
                    ScreenCapture.CaptureScreenshotIntoRenderTexture(screen);
                    if (!duelFrames[writeIndex])
                        duelFrames[writeIndex] = new RenderTexture(800,500,0,RenderTextureFormat.ARGB32);
                    Graphics.Blit(screen, duelFrames[writeIndex], uv.size, uv.position);
                    lastCapture = captureTimes[writeIndex] = now;
                    writeIndex = (writeIndex+1) % duelFrames.Length;
                    recorded = Mathf.Min(recorded+1,duelFrames.Length);
                }
                finally
                {
                    RenderTexture.active = previous;
                    RenderTexture.ReleaseTemporary(screen);
                }
            }
        }

        bool DrawReplay()
        {
            if (endingAt < 0) return false;
            double elapsed = Time.unscaledTimeAsDouble - endingAt;
            if (elapsed > 2.05 || (elapsed > .15 && lastCapture < endingAt))
            {
                ClearReplay();
                return false;
            }
            if (lastCapture < endingAt) return true; // Capture the final blow before overlaying results.
            double at = elapsed < .15 ? endingAt : endingAt - .85 + (elapsed-.15)*.5;
            int i = (writeIndex + duelFrames.Length - 1) % duelFrames.Length;
            for (int n=1; n<recorded && captureTimes[i]>at; n++)
                i = (i+duelFrames.Length-1) % duelFrames.Length;
            GUI.DrawTexture(ArenaRect, duelFrames[i]);
            Label(68,814,960,"마지막 일격   × 0.5",18,Gold,TextAnchor.MiddleCenter);
            return true;
        }

        void DrawCharges()
        {
            float tick = state.tick + Mathf.Clamp((float)(Time.unscaledTimeAsDouble - receivedAt) * 1000f / room.rules.tickMs, 0, 2);
            foreach (var swing in state.swings)
            {
                if (swing.tick <= tick || !fighters.TryGetValue(swing.from, out var source)) continue;
                var seal = SchoolSeal(source.augment);
                DrawCharge(498, 1 - (swing.tick - tick) / Mathf.Max(1, room.rules.windup), seal, "검");
                break;
            }
            foreach (var p in state.players)
            {
                if (p.hp <= 0 || p.aim < 0 || !motions.TryGetValue(p.id, out var motion) || motion.kind != Motion.Aim) continue;
                DrawCharge(448, motion.AimProgress(Time.unscaledTimeAsDouble), lotusSeal, "권");
                break;
            }
            bool plum = false, poison = false;
            foreach (var c in state.cues)
            {
                if (!plum && c.kind == "HU1" && tick < c.start + 8)
                {
                    DrawCharge(648, (tick-c.start)/8f, plumSeal, "검");
                    plum = true;
                }
                if (!poison && c.kind == "TU3" && tick < c.start + 12)
                {
                    DrawCharge(698, (tick-c.start)/12f, leafSeal, "독");
                    poison = true;
                }
            }
            Hazard rock = null, arrow = null;
            if (state.hazards == null) return;
            foreach (var hazard in state.hazards)
            {
                if (hazard.due <= tick) continue;
                if (hazard.kind == "rock")
                {
                    if (rock == null || hazard.due < rock.due) rock = hazard;
                }
                else if (arrow == null || hazard.due < arrow.due) arrow = hazard;
            }
            if (rock != null) DrawCharge(548, Mathf.InverseLerp(rock.start, rock.due, tick), fallingRock, "");
            if (arrow != null) DrawCharge(598, Mathf.InverseLerp(arrow.start, arrow.due, tick), arrowShot, "");
        }

        void DrawCharge(float x, float progress, Texture2D seal, string symbol)
        {
            const float y = 240;
            var matrix = GUI.matrix;
            var pivot = new Vector2(x, y);
            for (int i = 0; i < 40; i++)
            {
                GUIUtility.RotateAroundPivot(i * 9, pivot);
                Box(x - 1.8f, y - 21, 3.6f, 21, i < progress * 40 ? Gold : new Color32(158, 140, 111, 255));
                GUI.matrix = matrix;
            }
            if (seal == fallingRock) SkillFrame(fallingRock, 9, 6, 28, pivot, 54, .5f, .6f, 0, 1);
            else if (seal == arrowShot)
            {
                Disc(pivot, 15, Navy);
                GUIUtility.RotateAroundPivot(-45, pivot);
                GUI.DrawTexture(new Rect(x-14, y-5, 28, 10), arrowShot);
                GUI.matrix = matrix;
            }
            else if (seal) GUI.DrawTexture(new Rect(x - 14, y - 14, 28, 28), seal, ScaleMode.ScaleToFit);
            else Label(x - 20, y - 17, 40, symbol, 20, Ink, TextAnchor.MiddleCenter);
        }

        void DrawResult()
        {
            var result = state.result;
            string title = result.winner == 0 ? "무승부" : $"{result.nickname} 우승";
            bool hasKills = result.topKills?.value > 0;
            bool hasDamage = result.topDamage?.value > 0;
            bool hasLine = !string.IsNullOrEmpty(result.victoryLine);
            float leadersY = hasLine ? 602 : 494;
            var panel = new Rect(108, 312, 880, hasKills || hasDamage ? leadersY + 80 - 312 : 396);
            GUI.DrawTexture(panel, resultPaper, ScaleMode.ScaleAndCrop);
            Box(panel.x, panel.y, panel.width, panel.height, new Color32(255, 238, 201, 138));
            Label(108, 342, 880, "최종 판정", 19, Jade, TextAnchor.MiddleCenter);
            Label(108, 396, 880, title, 39, Vermilion, TextAnchor.MiddleCenter);
            if (hasLine)
            {
                text.fontSize = 24;
                text.normal.textColor = Ink;
                text.wordWrap = true;
                GUI.Label(new Rect(142, 460, 812, 122), "“" + result.victoryLine + "”", text);
                text.wordWrap = false;
            }
            if (hasKills)
                DrawLeader(hasDamage ? 134 : 348, leadersY, "최다 킬", result.topKills, "킬");
            if (hasDamage)
                DrawLeader(hasKills ? 562 : 348, leadersY, "최다 딜", result.topDamage, "");
        }

        // During a close fight, keep nameplates off the fighters and their impact flashes.
        bool LabelFits(Rect box)
        {
            if (box.xMin < 68 || box.xMax > 1028 || box.yMin < 215 || box.yMax > 815) return false;
            foreach (var other in occupied)
                if (box.Overlaps(other)) return false;
            return true;
        }

        Rect LabelSlot(float x, float y, float width, float height)
        {
            Rect At(float cx, float cy) => new Rect(Mathf.Clamp(cx-width/2, 68, 1028-width),
                Mathf.Clamp(cy-height/2, 215, 815-height), width, height);
            for (int ring = 0; ring < 4; ring++)
            {
                float dx = 26 + width/2 + ring * width;
                float dy = 33 + height/2 + ring * height;
                if (LabelFits(At(x,y-dy))) return At(x,y-dy);
                if (LabelFits(At(x-dx,y))) return At(x-dx,y);
                if (LabelFits(At(x+dx,y))) return At(x+dx,y);
                if (LabelFits(At(x,y+dy))) return At(x,y+dy);
                if (LabelFits(At(x-dx,y+dy))) return At(x-dx,y+dy);
                if (LabelFits(At(x+dx,y+dy))) return At(x+dx,y+dy);
            }
            return At(x,y-33-height/2);
        }

        Texture2D SchoolSeal(string sect) => sect == "hwasan" ? plumSeal : sect == "shaolin" ? lotusSeal :
            sect == "tang" ? leafSeal : null;

        void FighterTag(float x, float y, float width, string tag, int size, Color color, Texture2D seal)
        {
            if (!seal) { BattleText(x, y, width, tag, size, color); return; }
            text.fontSize = size;
            float nameWidth = Mathf.Min(width-16, text.CalcSize(new GUIContent(tag)).x+6);
            float left = x+(width-nameWidth-16)/2;
            BattleText(left, y, nameWidth, tag, size, color);
            var center = new Vector2(left+nameWidth+8, y+size*.5f+7);
            Disc(center, 8, new Color32(255, 238, 201, 255));
            GUI.DrawTexture(new Rect(center.x-7, center.y-7, 14, 14), seal, ScaleMode.ScaleToFit);
        }

        void FighterLabel(Fighter p, float x, float y, string mode, Color color)
        {
            string tag = string.IsNullOrEmpty(p.nickname) ? $"#{p.id}" : p.nickname;
            if (!p.online) mode += "·자동";
            string augment = "";
            foreach (var option in room.rules.augments)
                if (option.id == p.augment) augment = option.name;
            text.fontSize = 15;
            var seal = SchoolSeal(p.augment);
            var schoolColor = p.augment == "hwasan" ? Red : p.augment == "tang" ? Mint : Gold;
            float width = Mathf.Max(84, text.CalcSize(new GUIContent(tag)).x + (seal ? 24 : 8));
            float head = y-EffectGap(p)-(bodyRadius-19);
            float feet = y + (bodyRadius-19) + (qiLabels.Contains(p.id) ? 14 : 0);
            var top = new Rect(Mathf.Clamp(x-width/2, 68, 1028-width), head-67, width, 36);
            var bottom = new Rect(x-36, feet+24, 72, augment.Length == 0 ? 19 : 40);
            if (LabelFits(top) && LabelFits(bottom))
            {
                occupied.Add(top);
                occupied.Add(bottom);
                FighterTag(top.x, head-54, width, tag, 15, Color.white, seal);
                BattleText(x-40, head-71, 80, p.hp.ToString(), 14, color);
                BattleText(x-50, feet+19, 100, mode, 15, color);
                if (augment.Length > 0) FighterTag(x-46, feet+41, 92, augment, 15, schoolColor, seal);
                return;
            }

            // Keep the name and health together when the usual two rows would hide a neighbour.
            string detail = $"{mode} · {p.hp}";
            width = Mathf.Max(width, text.CalcSize(new GUIContent(detail)).x + 8);
            float height = augment.Length == 0 ? 38 : 56;
            var slot = LabelSlot(x, y, width, height);
            var edge = new Vector2(Mathf.Clamp(x, slot.xMin, slot.xMax), Mathf.Clamp(y, slot.yMin, slot.yMax));
            var delta = new Vector2(x, y) - edge;
            if (delta.magnitude > Mathf.Max(35, bodyRadius))
            {
                var matrix = GUI.matrix;
                GUIUtility.RotateAroundPivot(Mathf.Atan2(delta.y, delta.x) * Mathf.Rad2Deg, edge);
                Box(edge.x, edge.y, delta.magnitude - (bodyRadius-2), 1, color);
                GUI.matrix = matrix;
            }
            occupied.Add(slot);
            Box(slot.x, slot.y, width, height, Navy);
            FighterTag(slot.x, slot.y-5, width, tag, 14, Color.white, seal);
            Label(slot.x, slot.y+13, width, detail, 13, color, TextAnchor.MiddleCenter);
            if (augment.Length > 0) FighterTag(slot.x, slot.y+31, width, augment, 13, schoolColor, seal);
        }

        Vector2 Position(Fighter p)
        {
            var target = ArenaPoint(p.x, p.y);
            return travel.TryGetValue(p.id, out var path) ? path.Position(target, motionTime) : target;
        }

        void DrawAttackAreas(bool crowded)
        {
            var matrix = GUI.matrix;
            float scale = ArenaScale;
            GUI.BeginGroup(new Rect(68, 215, 960, 600));
            var groupMatrix = GUI.matrix;
            float windOpacity = crowded ? Mathf.Clamp(12f / Mathf.Max(1, winds.Count), .12f, .55f) : 1;
            // The 44-unit graph reaches 14 units either side of the pivot.
            foreach (var wind in winds)
            {
                int index = (int)((Time.unscaledTimeAsDouble - wind.start) * 30);
                var at = ArenaPoint(wind.center.x, wind.center.y);
                float alpha = windOpacity * Mathf.Lerp(1, .4f, Mathf.InverseLerp(7, 14, index));
                SkillFrame(wind.strong ? strongWind : poisonWind, 5, 3, index, at,
                    wind.radius * scale * (44f / 14f), .5f, .5f, 0, alpha);
                if (wind.radius > fan.reach && index < 8)
                {
                    var rim = JadeWind;
                    rim.a = alpha * .65f;
                    Disc(at, wind.radius*scale, rim, 1.5f);
                }
            }
            foreach (var p in state.players)
            {
                if (p.hp <= 0 || p.aim < 0) continue;
                var center = Position(p);
                foreach (var option in room.rules.augments)
                {
                    if (option.id != p.augment) continue;
                    float reach = (p.reach > 0 ? p.reach : option.reach) * scale;
                    if (p.augment == "shaolin" && p.aim >= 0)
                    {
                        GUIUtility.RotateAroundPivot(p.aim, center);
                        float width = (p.width > 0 ? p.width : option.width) * scale;
                        Box(center.x, center.y - width/2, reach, width, new Color(1,.7f,.2f,crowded ? .12f : .22f));
                        Box(center.x, center.y - width/2, reach, 1, Amber);
                        Box(center.x, center.y + width/2 - 1, reach, 1, Amber);
                        GUI.matrix = groupMatrix;
                    }
                    break;
                }
            }
            GUI.EndGroup();
            GUI.matrix = matrix;
        }

        // The 150-player view uses the same short tags for the whole round.
        void DrawNumber(int id, float center, float y)
        {
            if (numberStyle == null)
            {
                numberStyle = new GUIStyle(text) { fontSize = 10, alignment = TextAnchor.MiddleCenter };
                numberStyle.normal.textColor = Color.white;
            }
            if (!numbers.TryGetValue(id, out var tag))
            {
                var label = new GUIContent($"#{id}");
                tag = (label, Mathf.Min(60, numberStyle.CalcSize(label).x + 6));
                numbers.Add(id, tag);
            }
            Box(center - tag.width/2, y+5, tag.width, 14, new Color32(8, 19, 36, 220));
            numberStyle.Draw(new Rect(center-30, y, 60, 24), tag.label, false, false, false, false);
        }

        void BattleText(float x, float y, float width, string value, int size, Color color)
        {
            text.fontSize = size;
            float w = Mathf.Min(width, text.CalcSize(new GUIContent(value)).x + 6);
            Box(x + (width - w)/2, y + 5, w, size + 4, new Color32(8, 19, 36, 220));
            Label(x, y, width, value, size, color, TextAnchor.MiddleCenter);
        }

        static void Disc(Vector2 center, float radius, Color color, float edge = 0)
        {
            var rect = new Rect(center.x - radius, center.y - radius, 2*radius, 2*radius);
            GUI.DrawTexture(rect, Texture2D.whiteTexture, ScaleMode.StretchToFill, true, 0, color, edge, radius);
        }

        // The source graph is baked at 30 fps. Break=0 occupies frames 0..89,
        // Break=1 occupies 90..106. Restore the longest remaining mark after a burst.
        void DrawMountainMark(Fighter p, Vector2 center, int r)
        {
            double now = Time.unscaledTimeAsDouble;
            if (mountainBursts.TryGetValue(p.id, out var bursts))
            {
                for (int i = bursts.Count - 1; i >= 0; i--)
                {
                    int frame = (int)((now - bursts[i]) * 30);
                    if (frame >= 17) bursts.RemoveAt(i);
                    else SkillFrame(mountainMarkSheet, 12, 9, 90+frame, center, 4.4f*r, .5f, .5f, 0, 1);
                }
                if (bursts.Count > 0) return;
                mountainBursts.Remove(p.id);
            }
            if (p.mountainMark <= 0) return;
            double elapsed = (60-p.mountainMark)*room.rules.tickMs/1000.0 + now-receivedAt;
            SkillFrame(mountainMarkSheet, 12, 9, Mathf.Clamp((int)(elapsed*30), 0, 89),
                center, 4.4f*r, .5f, .5f, 0, 1);
        }

        void DrawRock(Hazard h, float tick)
        {
            // Frame 30 lands at the pivot (80,120), with a 28-pixel warning radius.
            int index = 30 + Mathf.FloorToInt(tick-h.due);
            if (index < 52)
                SkillFrame(fallingRock, 9, 6, index, ArenaPoint(h.x,h.y), h.radius*ArenaScale*160/28, .5f, .6f, 0, 1);
        }

        void DrawHazards()
        {
            if (state.hazards.Length == 0 && rockTails.Count == 0) return;
            float tick = state.tick + Mathf.Clamp((float)(Time.unscaledTimeAsDouble - receivedAt) * 1000f / room.rules.tickMs, 0, 2);
            GUI.BeginGroup(new Rect(68, 215, 960, 600));
            var matrix = GUI.matrix;
            foreach (var h in rockTails) DrawRock(h,tick);
            foreach (var h in state.hazards)
            {
                if (h.kind == "rock")
                {
                    if (state.tick < h.due || state.phase != "battle") DrawRock(h,tick);
                    continue;
                }
                Vector2 start = ArenaPoint(h.x,h.y);
                Vector2 path = ArenaPoint(h.endX,h.endY) - start;
                float length = path.magnitude;
                if (length <= 0 || h.travel <= 0) continue;
                float flight = Mathf.Clamp01((tick-h.due)/h.travel);
                if (flight >= 1) continue;
                float angle = Mathf.Atan2(path.y,path.x) * Mathf.Rad2Deg;
                int index = Mathf.Min(19, (int)(Mathf.InverseLerp(h.start,h.due,tick)*20));
                GUIUtility.RotateAroundPivot(angle, start);
                // Keep warning width independent of clipped path length.
                float height = h.radius * ArenaScale * 40 / 17;
                float tip = flight * length;
                GUI.color = new Color(1,1,1,1-flight);
                GUI.DrawTextureWithTexCoords(new Rect(start.x+tip, start.y-height/2, length-tip, height), arrowPath,
                    new Rect((index%4+flight)*.25f, (4-index/4)*.2f, (1-flight)*.25f, .2f));
                GUI.color = Color.white;
                if (tick >= h.due)
                    SkillFrame(arrowShot, 1, 1, 0, start+Vector2.right*tip, Mathf.Max(144,168*ArenaScale), 1, .5f, 0, 1);
                GUI.matrix = matrix;
            }
            GUI.EndGroup();
        }

        bool CompactLabels()
        {
            if (state.alive > DetailLimit) return true;
            if (state.hazards == null || state.hazards.Length == 0) return false;
            foreach (var p in state.players)
            {
                if (p.hp <= 0) continue;
                foreach (var q in state.players)
                    if (q.hp > 0 && p.id < q.id && Mathf.Abs(p.x-q.x)*ArenaScale<86 && Mathf.Abs(p.y-q.y)*ArenaScale<58)
                        return true;
            }
            return false;
        }

        static readonly string[] ZoneLevels = { "비어 있음", "여유", "보통", "혼잡" };
        static readonly Color[] ZoneColors = { Blue, Mint, Gold, Red };
        static readonly Vector2[] ZoneLabels = {
            new Vector2(480,180), new Vector2(680,241), new Vector2(680,375),
            new Vector2(480,436), new Vector2(280,375), new Vector2(280,241)
        };

        void DrawZones()
        {
            Label(875, 63, 520, $"구역 선택  ·  {state.remaining}초", 29, Vermilion, TextAnchor.MiddleRight);
            Box(44, 150, 1008, 700, Panel);
            Label(68, 162, 960, "휴대폰에서 시작 구역을 선택하세요", 22, Mint);
            GUI.color = new Color(.65f, .65f, .65f);
            GUI.DrawTexture(ArenaRect, background, ScaleMode.ScaleToFit);
            GUI.color = Color.white;
            var center = new Vector2(68 + 480, 215 + 308);
            var matrix = GUI.matrix;
            Box(center.x - 386, center.y - 1, 769, 2, Gold);
            float angle = Mathf.Atan(1.1f) * Mathf.Rad2Deg;
            GUIUtility.RotateAroundPivot(angle, center);
            Box(center.x - 183, center.y - 1, 366, 2, Gold);
            GUI.matrix = matrix;
            GUIUtility.RotateAroundPivot(-angle, center);
            Box(center.x - 183, center.y - 1, 366, 2, Gold);
            GUI.matrix = matrix;
            for (int i = 0; i < ZoneLabels.Length && i < state.density.Length; i++)
            {
                var p = ZoneLabels[i] + new Vector2(68, 215);
                int level = Mathf.Clamp(state.density[i], 0, 3);
                Box(p.x-66, p.y-36, 132, 72, Navy);
                Box(p.x-66, p.y-36, 132, 3, ZoneColors[level]);
                Label(p.x-66, p.y-34, 132, ((char)('A'+i)).ToString(), 23, Color.white, TextAnchor.MiddleCenter);
                Label(p.x-66, p.y-2, 132, ZoneLevels[level], 19, ZoneColors[level], TextAnchor.MiddleCenter);
            }
            DrawInvite();
            Label(1076, 670, 320, "먼저 고르면 외곽부터 배치됩니다", 17, Mint, TextAnchor.MiddleCenter);
            Label(1076, 716, 320, "미선택 시 가장 한산한 구역에 배정", 16, Dim, TextAnchor.MiddleCenter);
        }

        // Reserve the full frame, including the Hwasan hair layers.
        const int DetailLimit = 16;
        const int MarkerWidth = 34, MarkerHeight = 34;
        const int CrowdColumns = 960 / MarkerWidth, CrowdRows = 600 / MarkerHeight;
        readonly bool[] reserved = new bool[CrowdColumns * CrowdRows];
        readonly Dictionary<int, Vector2> markers = new();
        float boardZoom = 1, wideZoom = 1;
        Vector2 boardOffset, wideOffset;

        bool following;
        Vector2 cameraCenter;
        int bodyRadius = 19;

        Vector2 Project(Vector2 point) => point * boardZoom + boardOffset;
        Vector2 FighterPoint(Fighter actor) => new Vector2(68,215) + Project(Position(actor));
        Vector2 FighterPoint(float x, float y) => new Vector2(68,215) + Project(ArenaPoint(x,y));

        FeatureEvent feature;
        double featureStart, castStart;
        int castId;
        string castTitle;
        Color castColor;

        static string UltimateName(string kind) => kind switch
        {
            "HU1" => "일섬", "HU2" => "이십사수매화검법", "HU3" => "매화무영검",
            "SU1" => "백팔나한권", "SU2" => "역근회생공", "SU3" => "금강복마진",
            "TU1" => "만독귀원", "TU2" => "독무천리", "TU3" => "만천화우", _ => null
        };

        // Only the server chooses a headline. Pair its owner and tick with a real result
        // rather than inferring one from the headline, animation, or a simultaneous cast.
        bool DecisivePoint(BattleState next, FeatureEvent story, out Vector2? contact)
        {
            contact = default;
            foreach (var c in next.cues)
                if (c.owner == story.id && c.start == story.tick && c.kind == "H07Parry" && c.guards == 0)
                    return true;

            bool burst = false;
            foreach (var hit in next.feedback ?? Array.Empty<CombatFeedback>())
            {
                if (hit.owner != story.id || hit.tick != story.tick || hit.target == 0) continue;
                if (hit.kind == "T06") contact = ArenaPoint(hit.x, hit.y);
                if (hit.value <= 0) continue;
                if (hit.kind is "HU1" or "HU2" or "HU3" or "SU1" or "S11" or "TU3" or "T04" or "T05")
                {
                    contact = ArenaPoint(hit.x, hit.y);
                    return true;
                }
                if (hit.kind == "poison") burst = true;
            }
            return contact.HasValue && burst;
        }

        int lastFeatureSeq;
        CloseUp shot;

        sealed class CloseUp
        {
            public int owner;
            public Vector2? contact;
            public double start;
            double? release;
            float releaseWeight;

            public float Weight(double now)
            {
                float t = (float)(now - start);
                float weight = Mathf.SmoothStep(0, 1, Mathf.Min(t / .08f, (.45f - t) / .15f));
                if (!release.HasValue) return weight;
                float fade = Mathf.Clamp01(1 - (float)(now - release.Value) / .12f);
                return Mathf.Min(weight, releaseWeight * fade);
            }

            public void Return(double now)
            {
                if (release.HasValue) return;
                releaseWeight = Weight(now);
                release = now;
            }
        }

        void UpdateBroadcast(BattleState next, double now)
        {
            var story = next.broadcast?.focus;
            if (next.phase != "battle")
            {
                if (next.phase == "finished" && state?.phase == "battle" && state.alive == 2 &&
                    recorded >= 4 && now - lastCapture < .25) endingAt = now;
                feature = null;
                shot = null;
                castId = 0;
                return;
            }
            if (state?.phase != "battle" || next.tick < state.tick)
            {
                lastFeatureSeq = story?.seq ?? 0;
                return;
            }

            bool Fresh(int tick) => tick > state.tick && tick <= next.tick && next.tick - tick < 2;
            if (feature != null && (story?.seq != feature.seq || story.id != feature.id ||
                story.tick != feature.tick || !fighters.TryGetValue(feature.id, out var actor) || actor.hp <= 0))
            {
                feature = null;
                shot?.Return(now);
            }
            if (next.tick <= state.tick) return;
            if (story != null && story.seq > lastFeatureSeq)
            {
                lastFeatureSeq = story.seq;
                if (story.id != 0 && Fresh(story.tick) && fighters.TryGetValue(story.id, out var hero) && hero.hp > 0)
                {
                    bool decisive = DecisivePoint(next, story, out var contact);
                    if (decisive || next.alive != 2 || story.title == "기사회생")
                    {
                        feature = story;
                        featureStart = now;
                        castId = 0;
                        if (decisive && (shot == null || now - shot.start >= .45))
                            shot = new CloseUp { owner = hero.id, start = now, contact = contact };
                    }
                }
            }
            if ((feature != null && now - featureStart < 2.1) || now - castStart < (next.alive > DetailLimit ? 4 : 1)) return;
            foreach (var cue in next.cues)
            {
                if (!Fresh(cue.start) || !fighters.TryGetValue(cue.owner, out var p) || p.hp <= 0) continue;
                string title = UltimateName(cue.kind);
                if (title == null) continue;
                castStart = now;
                castId = cue.owner;
                castTitle = title;
                castColor = cue.kind[0] == 'H' ? Red : cue.kind[0] == 'S' ? Gold : Mint;
                break;
            }
        }

        float FeatureWeight()
        {
            if (feature == null) return 0;
            float age = (float)(Time.unscaledTimeAsDouble - featureStart);
            return Mathf.Clamp01(Mathf.Min(age/.26f, (2.1f-age)/.55f));
        }

        void DrawSpotlight(bool dense)
        {
            if (state.phase != "battle") return;
            float age = (float)(Time.unscaledTimeAsDouble - castStart);
            float weight = FeatureWeight();
            bool casting = weight <= 0 && castId != 0 && age < 1;
            if (!casting && weight <= 0) return;
            int id = casting ? castId : feature.id;
            if (!fighters.TryGetValue(id, out var p) || p.hp <= 0) return;
            var point = new Vector2(68,215) + Position(p);
            if (dense && markers.TryGetValue(id, out var mark))
                point = new Vector2(68,215) + (mark - new Vector2(68,215) - boardOffset) / boardZoom;
            if (casting) weight = Mathf.Clamp01(Mathf.Min(age/.12f,(1-age)/.34f));
            Box(68,215,960,600,new Color(.02f,.03f,.10f,weight * .2f));
            Color light = casting ? castColor : Gold;
            light.a = weight * (casting ? .06f : .1f);
            for (int i = 1; i <= 4; i++) Disc(point, (18 + 20*i) / boardZoom, light);
        }

        void UpdateCamera(float dt)
        {
            if (state.phase == "finished" && following)
            {
                bodyRadius = Mathf.Clamp(Mathf.RoundToInt(16 * ArenaScale * boardZoom), 12, 40);
                return;
            }
            if (state.phase != "battle" || state.alive > DetailLimit || state.alive == 0)
            {
                following = false;
                if (state.phase != "battle" || state.alive == 0)
                {
                    boardZoom = 1;
                    boardOffset = Vector2.zero;
                }
                bodyRadius = compact ? 16 : 19;
                return;
            }

            var min = new Vector2(float.PositiveInfinity, float.PositiveInfinity);
            var max = -min;
            void Include(Vector2 point, float radius)
            {
                min = Vector2.Min(min, point - Vector2.one * radius);
                max = Vector2.Max(max, point + Vector2.one * radius);
            }
            foreach (var p in state.players)
                if (p.hp > 0) Include(Position(p), 0);
            if (state.hazards != null) foreach (var h in state.hazards)
            {
                Include(ArenaPoint(h.x,h.y), h.radius * ArenaScale);
                if (h.kind != "rock") Include(ArenaPoint(h.endX,h.endY), h.radius * ArenaScale);
            }

            // Match broadcast.js in world units. The Unity board already excludes the HUD.
            float cap = state.alive <= 2 ? 3.6f : state.alive <= 4 ? 2.8f : state.alive <= 8 ? 2.1f : 1.6f;
            var half = new Vector2(407,238);
            var span = max - min;
            var center = (min + max) / 2;
            float target = Mathf.Min(cap * 960 / 1150 / ArenaScale,
                Mathf.Min(2*half.x / Mathf.Max(1,span.x), 2*half.y / Mathf.Max(1,span.y)));
            // Ease inward, but immediately widen and constrain the pan to keep everyone visible.
            float blend = following ? 1 - Mathf.Exp(-dt / .165f) : 1;
            boardZoom = Mathf.Min(target, Mathf.Lerp(boardZoom, target, blend));
            cameraCenter = Vector2.Lerp(cameraCenter, center, blend);
            var extent = half / boardZoom;
            cameraCenter = Vector2.Max(max - extent, Vector2.Min(min + extent, cameraCenter));
            boardOffset = new Vector2(480,300) - cameraCenter * boardZoom;
            bodyRadius = Mathf.Clamp(Mathf.RoundToInt(16 * ArenaScale * boardZoom), 12, 40);
            following = true;
        }

        static Vector2 Cell(int index) => new Vector2(
            21 + index % CrowdColumns * MarkerWidth, 28 + index / CrowdColumns * MarkerHeight);

        // Assign cells only once per packet. Interpolate the packed endpoints
        // together so every layer uses the same center even inside a crowd.
        readonly Dictionary<int, (Vector2 from, Vector2 to)> markerPaths = new();

        void SampleCrowd()
        {
            foreach (var entry in markerPaths)
            {
                var path = entry.Value;
                float t = travel.TryGetValue(entry.Key, out var movement) ? movement.Progress(motionTime) : 1;
                markers[entry.Key] = Vector2.Lerp(path.from, path.to, t);
            }
        }

        void FrameCrowd()
        {
            var min = new Vector2(960,600);
            var max = Vector2.zero;
            foreach (var p in state.players)
            {
                if (p.hp <= 0) continue;
                var point = ArenaPoint(p.x, p.y);
                min = Vector2.Min(min, point);
                max = Vector2.Max(max, point);
            }
            boardZoom = Mathf.Min(2.65f, Mathf.Min(912 / Mathf.Max(1,max.x-min.x),
                                                   534 / Mathf.Max(1,max.y-min.y)));
            var center = (min+max)/2;
            boardOffset = new Vector2(480,300) - center*boardZoom;
        }

        void LayoutCrowd(bool reframing)
        {
            markerPaths.Clear();
            occupied.Clear();
            Array.Clear(reserved, 0, reserved.Length);
            int available = reserved.Length, remaining = state.alive;
            Fighter hero = null;
            if (shot != null) fighters.TryGetValue(shot.owner, out hero);
            for (int index = hero == null ? 0 : -1; index < state.players.Length; index++)
            {
                var p = index < 0 ? hero : state.players[index];
                if (p.hp <= 0 || index >= 0 && p.id == hero?.id) continue;
                var point = Project(boardZoom != wideZoom ? Position(p) : ArenaPoint(p.x, p.y));
                // Test the real point before searching a free cell. Otherwise offscreen
                // fighters would occupy visible cells along the edges throughout the shot.
                if (reframing && boardZoom != wideZoom && (point.x < 0 || point.x >= 960 || point.y < 0 || point.y >= 600))
                {
                    remaining--;
                    continue;
                }
                var rect = new Rect(point.x-17,point.y-17,MarkerWidth,MarkerHeight);
                bool overlaps = false;
                foreach (var other in occupied)
                    if (rect.Overlaps(other)) { overlaps = true; break; }
                // Keep one free cell per remaining fighter even when an exact
                // placement straddles four cells.
                if (overlaps || available - remaining < 3)
                {
                    float closest = float.PositiveInfinity;
                    int slot = -1;
                    for (int i = 0; i < reserved.Length; i++)
                    {
                        if (reserved[i]) continue;
                        float d = (Cell(i)-point).sqrMagnitude;
                        if (d >= closest) continue;
                        closest = d;
                        slot = i;
                    }
                    point = Cell(slot);
                    reserved[slot] = true;
                    available--;
                    rect.center = point;
                }
                else
                {
                    for (int i = 0; i < reserved.Length; i++)
                    {
                        var delta = Cell(i)-point;
                        if (!reserved[i] && Mathf.Abs(delta.x)<MarkerWidth && Mathf.Abs(delta.y)<MarkerHeight)
                        {
                            reserved[i] = true;
                            available--;
                        }
                    }
                }
                remaining--;
                occupied.Add(rect);
                point += new Vector2(68,215);
                markerPaths[p.id] = (!reframing && markers.TryGetValue(p.id, out var from) ? from : point, point);
            }
            markers.Clear();
        }

        void DrawCrowdLinks()
        {
            var matrix = GUI.matrix;
            foreach (var p in state.players)
            {
                if (!markers.TryGetValue(p.id, out var point)) continue;
                var anchor = FighterPoint(p);
                var delta = point-anchor;
                if (delta.sqrMagnitude <= 256) continue;
                GUIUtility.RotateAroundPivot(Mathf.Atan2(delta.y,delta.x)*Mathf.Rad2Deg, anchor);
                Box(anchor.x,anchor.y,delta.magnitude,1,new Color32(51,71,97,102));
                GUI.matrix = matrix;
                Disc(anchor,2,new Color32(51,71,97,153));
            }
        }

        void DrawBattle()
        {
            string count = $"생존  {state.alive} / {state.count}명";
            string detail = state.bots > 0 ? $"봇 {state.bots}명 포함" : "연결됨";
            Label(875, 63, 520, $"{count}    ·    {detail}", 24, Jade, TextAnchor.MiddleRight);
            Box(44, 150, 1008, 700, Panel);
            Label(67, 162, 440, state.phase == "selection" ? $"카드 선택 · {state.remaining}초" : $"진행 {state.tick * room.rules.tickMs / 1000}초", 17, Dim);
            Label(824, 162, 70, "공격", 17, Red);
            Label(900, 162, 70, "수비", 17, Mint);
            Label(976, 162, 70, "회피", 17, Blue);
            Box(ArenaRect.x, ArenaRect.y, ArenaRect.width, ArenaRect.height, Navy);
            bool dense = state.phase == "battle" && state.alive > DetailLimit;
            var boardMatrix = GUI.matrix;
            bool transformed = dense || following;
            if (transformed)
            {
                var origin = new Vector2(68,215);
                var translation = origin*(1-boardZoom) + boardOffset;
                GUI.matrix = boardMatrix * Matrix4x4.TRS(translation, Quaternion.identity,
                    new Vector3(boardZoom,boardZoom,1));
                var clip = origin - boardOffset/boardZoom;
                GUI.BeginGroup(new Rect(clip.x,clip.y,960/boardZoom,600/boardZoom));
                // Restore the existing board coordinates for every effect inside this clip.
                GUI.BeginGroup(new Rect(-clip.x,-clip.y,1440,900));
            }
            float brightness = state.phase != "battle" ? .8f : state.alive switch
            {
                <= 2 => .41f, <= 4 => .5f, <= 8 => .58f, <= 16 => .65f, <= 50 => .73f, _ => .8f
            };
            GUI.color = new Color(1f, 1f, 1f, brightness);
            GUI.DrawTexture(ArenaRect, background, ScaleMode.ScaleToFit);
            GUI.color = Color.white;
            DrawSpotlight(dense);

            bool crowded = compact;
            if (!transformed) lighting.DrawShadows();
            DrawSkills();
            // Retain range boundaries without covering the arena in overlapping rings.
            bool denseSkills = crowded && (state.cues?.Length ?? 0) + (state.walls?.Length ?? 0) > 8;
            var rangeColor = JadeWind;
            var wallColor = Gold;
            if (denseSkills)
            {
                rangeColor.a = .2f;
                wallColor.a = .35f;
            }
            if (state.cues != null) foreach (var cue in state.cues)
            {
                var center = ScreenPoint(cue.x, cue.y);
                var saved = GUI.matrix;
                if (cue.kind == "HU1")
                {
                    GUIUtility.RotateAroundPivot(cue.angle, center);
                    float half = 21.6f*ArenaScale;
                    Box(center.x, center.y-half, 162*ArenaScale, 2*half, new Color(1,.5f,.3f,denseSkills ? .12f : .24f));
                    Box(center.x, center.y-half, 162*ArenaScale, 1.5f, Coral);
                    Box(center.x, center.y+half-1.5f, 162*ArenaScale, 1.5f, Coral);
                }
                else if (cue.kind is "TU1" or "TU2" or "TU3" or "HU3")
                {
                    if (fighters.TryGetValue(cue.owner, out var caster))
                        center = new Vector2(68,215) + Position(caster);
                    float radius = cue.kind == "TU2" ? 172.8f : cue.kind == "HU3" ? 108 : 144;
                    Disc(center,radius*ArenaScale,cue.kind == "HU3" ? Coral : rangeColor,2);
                }
                GUI.matrix = saved;
            }
            if (state.walls != null) foreach (var w in state.walls)
                Disc(ScreenPoint(w.x, w.y),72*ArenaScale,wallColor,3);
            DrawAfterimages(following ? bodyRadius/boardZoom : bodyRadius);
            DrawAttackAreas(crowded);
            DrawDust(following ? bodyRadius/boardZoom : bodyRadius);
            DrawSwings(crowded);
            DrawHazards();
            if (transformed)
            {
                GUI.EndGroup();
                GUI.EndGroup();
                GUI.matrix = boardMatrix;
            }
            // Clip projected layers too. In a close-up even packed effects can cross the HUD.
            bool clipBodies = following || boardZoom != wideZoom;
            if (clipBodies)
            {
                GUI.BeginGroup(ArenaRect);
                GUI.BeginGroup(new Rect(-68,-215,1440,900));
            }
            if (dense) DrawCrowdLinks();
            if (transformed) lighting.DrawShadows();
            DrawForceCombos(dense, bodyRadius);
            DrawPlumBlinks(dense, false);
            DrawBodyEffects(dense, false);
            DrawScent(dense, bodyRadius, false);
            lighting.DrawBodies();
            DrawScent(dense, bodyRadius, true);
            DrawBodyEffects(dense, true);
            DrawPlumBlinks(dense, true);
            DrawAccents(dense);
            occupied.Clear();
            if (!crowded)
            {
                foreach (var fighter in state.players)
                {
                    if (fighter.hp <= 0) continue;
                    var center = FighterPoint(fighter);
                    if (!ArenaRect.Contains(center)) continue;
                    occupied.Add(new Rect(center.x-bodyRadius-5, center.y-bodyRadius-12, 2*bodyRadius+10, 2*bodyRadius+17));
                }
            }
            int augmented = 0;
            foreach (var p in state.players)
            {
                if (p.hp <= 0)
                {
                    if (mountainBursts.ContainsKey(p.id)) DrawMountainMark(p, FighterPoint(p), bodyRadius);
                    continue;
                }
                bool hasAugment = !string.IsNullOrEmpty(p.augment);
                if (hasAugment) augmented++;
                if (blinking.Contains(p.id)) continue;
                var point = FighterPoint(p);
                if (!ArenaRect.Contains(point) && boardZoom != wideZoom) continue;
                float x = point.x, y = point.y;
                Color color = p.mode == "attack" ? Red : p.mode == "guard" ? Mint : Blue;
                string mode = p.mode == "attack" ? "공격" : p.mode == "guard" ? "수비" : "회피";
                if (dense)
                {
                    if (!markers.TryGetValue(p.id, out var mark)) continue;
                    x = mark.x;
                    y = mark.y;
                }
                int r = bodyRadius;
                if (p.mountainMark > 0) Disc(new Vector2(x,y), r * 1.22f, MarkRing, 2);
                if (p.augment == "shaolin" && p.shield > 0) Disc(new Vector2(x,y), r * 1.1f, Gold, 3);
                DrawMountainMark(p, new Vector2(x,y), r);
                if (p.hp > 0 && p.poisonStage > 0 && p.poisonStrong && strongPoisonSheet)
                {
                    bool burst = p.poisonStage == 5;
                    int age = burst ? p.poisonAge : 0;
                    int index = burst ? 64+age : (p.poisonStage-1)*16 + state.tick/2%16;
                    // Match the shader's head-to-floor offset and the web client's fall.
                    float drop = age < 2 ? 0 : age == 2 ? .36f : 1;
                    float anchor = Mathf.Lerp(y-r-BodyEffectGap(p), y+r-100*9.6f/50, drop);
                    SkillFrame(strongPoisonSheet, 16, 5, index, new Vector2(x,anchor), 100, .5f, .5f, 0,
                        burst && dense && p.id != feature?.id ? .68f : 1);
                }
                else if (p.hp > 0 && p.poisonStage > 0)
                {
                    int index = (p.poisonStage-1)*16 + state.tick/2%16;
                    var crest = new Vector2(x, y-r-BodyEffectGap(p)-14);
                    SkillFrame(poisonSheet, 16, 5, index, crest, 28, .5f, .5f, 0, 1);
                }
                if (forceMarks.TryGetValue(p.id, out var starts))
                    for (int i = 0; i < p.force; i++)
                    {
                        int frame = Mathf.Min(19, (int)((Time.unscaledTimeAsDouble-starts[i])*30));
                        SkillFrame(forceStack, 10, 6, 20*i+frame, new Vector2(x,y), 4.4f*r,
                            .5f, .5f, 0, 1, facingRight.Contains(p.id));
                    }
                if (p.stunUntil > state.tick)
                {
                    mode = "기절";
                    color = Gold;
                    Disc(new Vector2(x,y), r+3, Gold, 2);
                    Box(x-r, y+r+2, 2*r*(p.stunUntil-state.tick)*room.rules.tickMs/1000f, 3, Gold);
                }
                if (state.alive > DetailLimit) continue;
                if (crowded && hasAugment)
                    Box(x+r-4, y-r, 5, 5, p.augment == "hwasan" ? Red : p.augment == "shaolin" ? Gold : Mint);
                float head = y-r-EffectGap(p);
                Box(x-r-5, head-11, 2*r+10, 7, Navy);
                Box(x-r-4, head-10, (2*r+8)*p.hp / (float)room.rules.maxHp, 5, color);
                if (crowded)
                    DrawNumber(p.id, x, head-33);
                else
                    FighterLabel(p, x, y, mode, color);
            }
            if (clipBodies)
            {
                GUI.EndGroup();
                GUI.EndGroup();
            }
            if (state.phase == "selection" && state.remaining >= 58)
            {
                GUI.DrawTexture(new Rect(303, 437, 490, 138), lobbyPaper);
                Label(303, 470, 490, "문파 선택", 56, Vermilion, TextAnchor.MiddleCenter);
            }
            if (state.phase == "battle") DrawCharges();
            DrawDamage(dense);
            string heading = state.phase == "selection" ? $"선택 완료 {state.picked}/{state.selecting}명" :
                state.alive == 2 ? "최후의 결투" : $"문파 {augmented}명";
            Label(420, 162, 280, heading, 17, Gold, TextAnchor.MiddleCenter);
            if (state.phase == "battle")
            {
                if (FeatureWeight() > 0 && fighters.TryGetValue(feature.id, out var hero) && hero.hp > 0)
                    Label(68, 814, 960, $"{hero.nickname}   ·   {feature.title}", 18, Gold, TextAnchor.MiddleCenter);
                else if (castId != 0 && Time.unscaledTimeAsDouble - castStart < 1 &&
                         fighters.TryGetValue(castId, out var caster) && caster.hp > 0)
                    Label(68, 814, 960, $"{caster.nickname}   ·   {castTitle}", 18, castColor, TextAnchor.MiddleCenter);
            }
            if (state.phase == "finished" && !DrawReplay()) DrawResult();
            DrawInvite();
            Box(1076, 652, 320, 198, Panel);
            Label(1098, 667, 275, "최근 전투", 18, Mint);
            if (state.hits.Length == 0) Label(1098, 714, 275, "최근 타격이 없습니다", 16, Dim);
            for (int i = 0; i < Mathf.Min(3,state.hits.Length); i++)
            {
                var h = state.hits[state.hits.Length-1-i];
                string source = h.kind switch
                {
                    "rock" => "바위", "arrow" => "화살", _ => h.from.ToString()
                };
                int row = 708 + i*37;
                Label(1098, row, 62, $"#{h.id}", 15, Color.white);
                Label(1160, row, 94, $"{source} → {h.to}", 15, Color.white);
                Label(1250, row, 50, h.Result, h.damage > 0 ? 15 : 13, Color.white, TextAnchor.MiddleRight);
                Label(1300, row, 76, $"체력 {h.hp}", 15, Color.white, TextAnchor.MiddleRight);
            }
        }
    }
}
