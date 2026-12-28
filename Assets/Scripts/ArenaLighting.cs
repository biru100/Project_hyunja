using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering.Universal;
using UnityEngine.VFX;
using Object = UnityEngine.Object;

namespace Hyunja
{
    // The server and the 960 x 600 board use top-left coordinates. Only the
    // character camera flips Y. Other IMGUI elements keep their original space.
    internal sealed class ArenaLighting : IDisposable
    {
        const int Layer = 30;
        const float KeyShade = .32f, Reflection = .42f;
        const float CastLength = 3f, ShadowOpacity = .62f, CastOpacity = .34f;
        static readonly Vector2 Key = new Vector2(-.65f, .76f).normalized;
        static readonly Color Fire = new Color32(255, 135, 61, 255);
        static readonly Color Gold = new Color32(255, 207, 88, 255);
        static readonly Color Mint = new Color32(95, 229, 187, 255);

        readonly GameObject root;
        readonly Camera camera, main;
        readonly bool restoreLayer;
        readonly RenderTexture board, shadow;
        RenderTexture straight, litFence;
        readonly Dictionary<string, VisualEffectAsset> victoryAssets = new()
        {
            ["hwasan"] = Resources.Load<VisualEffectAsset>("Victory_Hwasan"),
            ["tang"] = Resources.Load<VisualEffectAsset>("Victory_Tang"),
            ["shaolin"] = Resources.Load<VisualEffectAsset>("Victory_Shaolin")
        };
        VisualEffect victory;
        RenderTexture victoryBoard;
        int victoryFrame;
        const int Poses = 6, Cell = 34;
        readonly Sprite[,] frames;
        // All appearances share the normal, shield, damage and Diamond Body materials.
        readonly Material[] materials = new Material[4];
        float arenaScale;
        Vector2 arenaOffset;
        readonly List<SpriteRenderer> bodies = new();
        readonly List<(Rect bounds, bool hidden)> feet = new();
        readonly List<Light2D> lights = new();
        readonly List<(Hazard cue, Vector2 at)> endings = new();
        int bodyCount, lightCount;
        bool translucent;

        static RenderTexture Target(string name, int width, int height, int depth = 0)
        {
            var rt = new RenderTexture(width, height, depth, RenderTextureFormat.ARGB32) {
                name = name, filterMode = FilterMode.Point,
                wrapMode = TextureWrapMode.Clamp
            };
            rt.Create();
            return rt;
        }

        GameObject Child(string name)
        {
            var obj = new GameObject(name) { layer = Layer };
            obj.transform.SetParent(root.transform, false);
            return obj;
        }

        public ArenaLighting(Transform owner, Texture2D characters)
        {
            root = new GameObject("Arena lighting");
            root.transform.SetParent(owner, false);
            // Baked rows run top to bottom. Keep the 32px artwork centered within its padding.
            int rows = characters.height / Cell;
            frames = new Sprite[rows, Poses];
            for (int row = 0; row < rows; row++)
                for (int pose = 0; pose < Poses; pose++)
                    frames[row, pose] = Sprite.Create(characters,
                        new Rect(pose * Cell, (rows - 1 - row) * Cell, Cell, Cell),
                        Vector2.one * .5f, 1, 0, SpriteMeshType.FullRect);
            var shader = Resources.Load<Shader>("ArenaSage");
            for (int i = 0; i < materials.Length; i++)
            {
                var m = materials[i] = new Material(shader);
                m.SetFloat("_Flash", i);
                m.SetVector("_Sun", new Vector4(Key.x, Key.y, KeyShade, 0));
                m.SetFloat("_Bounce", Reflection);
            }

            shadow = Target("Foot shadow", 32, 12);
            materials[0].SetVector("_Cast", new Vector4(-Mathf.Sign(Key.x) * CastLength, -1, ShadowOpacity, CastOpacity));
            var saved = RenderTexture.active;
            Graphics.Blit(Texture2D.whiteTexture, shadow, materials[0], 2);
            RenderTexture.active = saved;

            board = Target("Lit fighters", 960, 600, 24);
            main = Camera.main;
            restoreLayer = main && (main.cullingMask & (1 << Layer)) != 0;
            if (main) main.cullingMask &= ~(1 << Layer);
            camera = Child("Fighter camera").AddComponent<Camera>();
            camera.enabled = false;
            // URP culls lights by layer too. SampleScene's Global Light 2D is on Default.
            camera.cullingMask = (1 << Layer) | 1;
            camera.orthographic = true;
            camera.orthographicSize = 300;
            camera.transform.position = new Vector3(480, -300, -10);
            camera.nearClipPlane = .1f;
            camera.farClipPlane = 20;
            camera.allowHDR = false;
            camera.allowMSAA = false;
            camera.clearFlags = CameraClearFlags.SolidColor;
            camera.backgroundColor = Color.clear;
            camera.targetTexture = board;
            camera.depth = -10;
            camera.GetUniversalAdditionalCameraData().renderPostProcessing = false;
        }

        public void Dispose()
        {
            StopVictory();
            root.SetActive(false);
            if (main && restoreLayer) main.cullingMask |= 1 << Layer;
            camera.targetTexture = null;
            Object.Destroy(root);
            foreach (var m in materials) Object.Destroy(m);
            foreach (var s in frames) Object.Destroy(s);
            Object.Destroy(shadow);
            if (litFence) Object.Destroy(litFence);
            Object.Destroy(board);
            if (straight) Object.Destroy(straight);
        }

        public void Reset()
        {
            endings.Clear();
            camera.enabled = false;
            bodyCount = lightCount = 0;
            HideUnused();
        }

        // HU1 and TU3 resolve as their warning disappears. Keep the warning's
        // last position for three ticks, never track a caster who just hid.
        public void Snapshot(BattleState previous, BattleState next, Dictionary<int,Fighter> last)
        {
            if (next.phase != "battle" || previous?.phase != "battle" || previous.tick > next.tick)
                Reset();
            else
            {
                for (int i = endings.Count - 1; i >= 0; i--)
                    if (next.tick >= endings[i].cue.until + 3) endings.RemoveAt(i);
                foreach (var c in previous.cues)
                {
                    if ((c.kind != "HU1" && c.kind != "TU3") || previous.tick >= c.until ||
                        next.tick < c.until || next.tick >= c.until + 3) continue;
                    var at = c.kind == "TU3" && last.TryGetValue(c.owner, out var p)
                        ? new Vector2(p.x,p.y) : new Vector2(c.x,c.y);
                    endings.Add((c, at));
                }
            }
        }

        public void Begin(bool updateBodies, float scale, Vector2 offset)
        {
            arenaScale = scale;
            arenaOffset = offset;
            camera.enabled = true;
            lightCount = 0;
            if (!updateBodies) return;
            bodyCount = 0;
            translucent = false;
        }

        public void Body(Fighter p, Fighter pose, Vector2 center, int radius, int flash, Vector2 scale,
                         Vector2 offset, float lean, bool facingRight, int cutFrame)
        {
            if (bodyCount == bodies.Count)
            {
                var sr = Child("Sage").AddComponent<SpriteRenderer>();
                sr.sortingOrder = bodyCount;
                bodies.Add(sr);
                feet.Add(default);
            }
            var body = bodies[bodyCount++];
            bool hidden = flash == 0 && p.hidden;
            translucent |= hidden;
            // Align the 12-row shadow strip to row 24 of the 32 px body, with feet at row 30.
            float pixel = radius / 16f;
            feet[bodyCount - 1] = (new Rect(68 + center.x - radius, 215 + center.y + 8 * pixel,
                2 * radius, 12 * pixel), hidden);
            int hair = p.hair >= 1 && p.hair <= 3 ? p.hair : 0;
            int row = p.augment switch
            {
                "shaolin" when cutFrame >= 0 => 20 + Mathf.Min(hair, 2),
                "shaolin" => hair switch { 1 => 11, 2 => 2, _ => 1 },
                "hwasan" => (cutFrame >= 0 ? 12 : 3) + hair,
                "tang" => (cutFrame >= 0 ? 16 : 7) + hair,
                _ => 0
            };
            var frame = frames[row, cutFrame >= 0 ? cutFrame : pose.walkFrame];
            var mat = materials[flash];
            // Rotate and scale around the feet. Shadows and labels stay on their original anchors.
            float pivot = .875f * radius;
            var foot = new Vector3(center.x + offset.x, -center.y - offset.y - pivot, 0);
            var rotation = Quaternion.Euler(0, 0, -lean);
            body.transform.SetPositionAndRotation(foot + rotation * (Vector3.up * (pivot * scale.y)), rotation);
            body.flipX = facingRight;
            body.transform.localScale = new Vector3(scale.x, scale.y, 1) * pixel;
            if (body.sprite != frame) body.sprite = frame;
            if (body.sharedMaterial != mat) body.sharedMaterial = mat;
            body.color = new Color(1,1,1,hidden ? .45f : 1);
            body.enabled = true;
        }

        public void HideUnused()
        {
            for (int i = bodyCount; i < bodies.Count && bodies[i].enabled; i++) bodies[i].enabled = false;
            for (int i = lightCount; i < lights.Count && lights[i].enabled; i++) lights[i].enabled = false;
        }

        public void DrawShadows()
        {
            var prior = GUI.color;
            bool hidden = false;
            for (int i = 0; i < bodyCount; i++)
            {
                var foot = feet[i];
                if (hidden != foot.hidden)
                {
                    hidden = foot.hidden;
                    GUI.color = hidden ? new Color(1,1,1,.45f) : prior;
                }
                GUI.DrawTexture(foot.bounds, shadow);
            }
            GUI.color = prior;
        }

        // Use the isolated fighter camera so the graph's Fit Camera block fills the
        // presentation without drawing over the main camera or changing the scene.
        public bool StartVictory(string sect)
        {
            if (!SystemInfo.supportsComputeShaders ||
                !victoryAssets.TryGetValue(sect, out var asset) || !asset) return false;
            // The calligraphy uses the actual render target aspect for its layout.
            victoryBoard = Target("Victory", 960, 540, 24);
            camera.targetTexture = victoryBoard;
            camera.orthographicSize = 270;
            var overlay = Child(asset.name);
            overlay.transform.position = new Vector3(480, -300, 0);
            victory = overlay.AddComponent<VisualEffect>();
            victory.visualEffectAsset = asset;
            victory.pause = true;
            victoryFrame = 0;
            materials[0].SetFloat("_Victory", 1);
            overlay.GetComponent<VFXRenderer>().sortingOrder = 2;
            return true;
        }

        public void StopVictory()
        {
            if (!victory) return;
            victory.gameObject.SetActive(false);
            Object.Destroy(victory.gameObject);
            victory = null;
            materials[0].SetFloat("_Victory", 0);
            camera.targetTexture = board;
            camera.orthographicSize = 300;
            Object.Destroy(victoryBoard);
            victoryBoard = null;
            Reset();
        }

        public void StageVictory(Fighter winner, Fighter opponent, double age)
        {
            // The shader samples at 30 fps. Keep its fade on the same clock as the result
            // even when a slow frame exceeds the project's VFX maximum delta time.
            int frame = (int)(age * 30) + 1;
            if (frame > victoryFrame)
            {
                victory.Simulate(1f / 30, (uint)(frame - victoryFrame));
                victoryFrame = frame;
            }
            Begin(true, 1, Vector2.zero);
            // Keep the pair clear of Tang's fan and centered inside Shaolin's beads.
            float center = winner.augment switch { "tang" => 565, "shaolin" => 480, _ => 513 };
            float x = opponent == null ? 480 : center - 85;
            Body(winner, winner, new Vector2(x, 316), 54, 0, Vector2.one, Vector2.zero, 0, false, -1);
            if (opponent != null)
                Body(opponent, opponent, new Vector2(center + 85, 316), 54, 0, Vector2.one, Vector2.zero, 0, false, -1);
            HideUnused();
            translucent = true;
        }

        // Match the ground tint without lowering fence alpha or projecting foot shadows onto it.
        public RenderTexture LightFence(Texture2D fence, Rect boardRect, Color baseColor, float brightness,
            Vector2 center, float zoom, Color shade, Color light)
        {
            if (!litFence)
            {
                litFence = Target("Lit arena fence", fence.width, fence.height);
                litFence.filterMode = fence.filterMode;
            }
            float scale = boardRect.width / fence.width;
            Vector2 origin = boardRect.center - new Vector2(fence.width, fence.height) * (.5f * scale);
            var material = materials[0];
            baseColor.a = brightness;
            material.SetVector("_BoardBase", baseColor);
            material.SetVector("_BoardShade", shade);
            material.SetVector("_BoardLight", light);
            material.SetVector("_BoardSpot", new Vector4(center.x - origin.x, center.y - origin.y, scale, zoom));
            var saved = RenderTexture.active;
            Graphics.Blit(fence, litFence, material, 3);
            RenderTexture.active = saved;
            return litFence;
        }

        public void DrawBodies(Rect destination)
        {
            RenderTexture display = camera.targetTexture;
            if (translucent)
            {
                if (!straight || straight.height != display.height)
                {
                    if (straight) Object.Destroy(straight);
                    straight = Target("Straight alpha fighters", display.width, display.height);
                }
                var prior = RenderTexture.active;
                Graphics.Blit(display, straight, materials[0], 1);
                RenderTexture.active = prior;
                display = straight;
            }
            GUI.DrawTexture(destination, display);
        }

        void Glow(Color tint, Vector2 center, float radius, float strength)
        {
            if (strength <= .05f || radius <= 0) return;
            if (lights.Count == lightCount)
            {
                var l = Child("Reflected light").AddComponent<Light2D>();
                l.lightType = Light2D.LightType.Point;
                l.blendStyleIndex = 1; // Additive in Renderer2D.asset
                l.shadowsEnabled = false;
                l.pointLightInnerRadius = 0;
                l.falloffIntensity = .55f;
                lights.Add(l);
            }
            var lamp = lights[lightCount++];
            lamp.enabled = true;
            // All attack geometry stays in world units until it reaches the 960 x 600 camera.
            lamp.transform.position = new Vector3(center.x * arenaScale + arenaOffset.x, -center.y * arenaScale - arenaOffset.y, 0);
            lamp.pointLightOuterRadius = radius * arenaScale;
            lamp.color = tint;
            lamp.intensity = strength * Reflection;
        }

        static Vector2 Direction(float radians) => new Vector2(Mathf.Cos(radians), Mathf.Sin(radians));

        public void Blade(Vector2 origin, float degrees, float reach, float progress)
        {
            float angle = degrees * Mathf.Deg2Rad + .93f - Mathf.Min(1,progress*4) * 1.42f;
            Glow(Fire, origin + Direction(angle) * (.68f * reach), 1.07f * reach,
                .9f * Mathf.Min(1,(1-progress)*1.6f));
        }

        public void Combat(BattleState state, Dictionary<int,Fighter> players, AugmentOption fist, float tick,
                           Dictionary<int,Hazard> flurries)
        {
            foreach (var s in state.swings)
            {
                float age = tick - s.tick;
                if (!s.thrust || s.pull > 0 || fist == null || age < 0 || age >= fist.travel + fist.fade) continue;
                bool flurry = flurries.TryGetValue(s.from, out var cue) &&
                              (cue.kind == "SU1" ? s.tick >= cue.start : s.tick < cue.start);
                float progress = s.reach > 0 && !flurry ? 1 : Mathf.Min(1, age / fist.travel);
                if (progress <= 0) continue;
                float distance = (s.reach > 0 ? s.reach : fist.reach) * progress;
                float radius = (s.width > 0 ? s.width : fist.width) / 2 + 22;
                int count = Mathf.Max(1,Mathf.CeilToInt(distance / radius));
                var step = Direction(s.angle * Mathf.Deg2Rad) * (distance/count);
                for (int i = 1; i <= count; i++)
                    Glow(Gold, new Vector2(s.x,s.y) + step*i, radius,
                        .86f * Mathf.Min(1, (fist.travel + fist.fade - age) / fist.fade));
            }
            foreach (var c in state.cues)
            {
                var pos = c.kind != "HU1" && players.TryGetValue(c.owner, out var p)
                    ? new Vector2(p.x,p.y) : new Vector2(c.x,c.y);
                Ultimate(c, pos, tick, players);
            }
            foreach (var end in endings) Ultimate(end.cue, end.at, tick, players);
            // SU3 can end early when its owner dies. Use the actual wall, not the cast position.
            foreach (var w in state.walls)
                for (int i = 0; i < 8; i++)
                    Glow(Gold, new Vector2(w.x,w.y) + Direction(i * Mathf.PI / 4)*72,
                        50, .74f * Mathf.Min(1,(w.until-tick)/3));
        }

        void Ultimate(Hazard c, Vector2 at, float tick, Dictionary<int,Fighter> players)
        {
            if (tick < c.start || c.until <= c.start) return;
            float t = (tick - c.start) / (c.until - c.start);
            float remaining = c.until - tick;
            if (c.kind == "HU1" || c.kind == "TU3")
            {
                float power = remaining > 0 ? .12f + .25f*t : 1 + remaining/3;
                if (c.kind == "TU3") Glow(Mint, at, 144, power);
                else
                {
                    var step = Direction(c.angle * Mathf.Deg2Rad) * (54 * Mathf.Min(1,t));
                    for (int i = 0; i < 4; i++) Glow(Fire, at + i*step, 52, power);
                }
                return;
            }
            if (remaining <= 0) return;
            float glow = (.44f + .56f*Mathf.Pow(1-t,6)) * Mathf.Min(1,remaining/3);
            switch (c.kind)
            {
                case "HU2":
                    if (players.TryGetValue(c.target, out var q))
                        Glow(Fire, new Vector2(q.x,q.y) + Direction(t * 6 * Mathf.PI)*18, 61, .92f);
                    break;
                case "HU3": Glow(Fire, at, 108, .96f*(1-t*t)); break;
                case "SU1": Glow(Gold, at, 48, glow); break;
                case "SU2": Glow(Gold, at, 44, glow*(.86f+.14f*Mathf.Cos(t*6*Mathf.PI))); break;
                case "TU1": Glow(Mint, at, 144-90*t, .85f*(1-t*t*t*t)); break;
                case "TU2": Glow(Mint, at, 172.8f, glow*.86f); break;
            }
        }
    }
}
