Shader "Hyunja/Arena Sage"
{
    Properties
    {
        [PerRendererData] _MainTex("Body", 2D) = "white" {}
        _Flash("Hit flash", Float) = 0
        [HideInInspector] _Victory("Composite victory in linear space", Float) = 0
        _Sun("Key direction and depth", Vector) = (-0.65,0.76,0.32,0)
        _Bounce("Maximum reflected light", Range(0,1)) = 0.42
        [HideInInspector] _Color("Tint", Color) = (1,1,1,1)
        [HideInInspector] _RendererColor("Renderer color", Color) = (1,1,1,1)
    }
    SubShader
    {
        Tags { "Queue"="Transparent" "RenderType"="Transparent" "RenderPipeline"="UniversalPipeline" }
        ZWrite Off
        Cull Off

        Pass
        {
            Name "Sage"
            Tags { "LightMode"="Universal2D" }
            Blend SrcAlpha OneMinusSrcAlpha, One OneMinusSrcAlpha
            HLSLPROGRAM
            #pragma vertex Vert
            #pragma fragment Frag
            #pragma multi_compile_instancing
            #pragma multi_compile USE_SHAPE_LIGHT_TYPE_0 __
            #pragma multi_compile USE_SHAPE_LIGHT_TYPE_1 __
            #include "Packages/com.unity.render-pipelines.universal/Shaders/2D/Include/Core2D.hlsl"
            #include "Packages/com.unity.render-pipelines.core/ShaderLibrary/Color.hlsl"
            #include "Packages/com.unity.render-pipelines.universal/Shaders/2D/Include/ShapeLightTextures.hlsl"

            struct Attributes { COMMON_2D_INPUTS half4 color : COLOR; };
            struct Varyings { COMMON_2D_LIT_OUTPUTS half2 opacityFlip : TEXCOORD2; };
            TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
            CBUFFER_START(UnityPerMaterial)
                float4 _Sun;
                float _Flash, _Bounce, _Victory;
            CBUFFER_END

            Varyings Vert(Attributes v)
            {
                UNITY_SETUP_INSTANCE_ID(v);
                Varyings o = (Varyings)0;
                UNITY_INITIALIZE_VERTEX_OUTPUT_STEREO(o);
                o.positionCS = TransformObjectToHClip(UnityFlipSprite(v.positionOS, unity_SpriteProps.xy));
                o.uv = v.uv;
                o.lightingUV = ComputeScreenPos(o.positionCS).xy / o.positionCS.w;
                o.opacityFlip = half2(v.color.a * unity_SpriteColor.a, unity_SpriteProps.x);
                return o;
            }

            half4 Frag(Varyings i) : SV_Target
            {
                UNITY_SETUP_STEREO_EYE_INDEX_POST_VERTEX(i);
                half4 ink = SAMPLE_TEXTURE2D(_MainTex, sampler_MainTex, i.uv);
                clip(ink.a - .001);
                // Light the original 32px area, excluding the one-pixel border.
                half2 cell = (frac(i.uv * float2(6, 7)) * 34 - 1) / 32;
                cell.x = .5 + (cell.x - .5) * i.opacityFlip.y;
                half shade = saturate(.52 - dot((cell - half2(.53,.48))*1.45, _Sun.xy));
                half3 color = ink.rgb * (1 - shade * _Sun.z * half3(1.12,1,.68));
                #if USE_SHAPE_LIGHT_TYPE_0
                    color *= SAMPLE_SHAPE_LIGHT_TEXTURE(0, i.lightingUV).rgb;
                #endif
                #if USE_SHAPE_LIGHT_TYPE_1
                    // Clamp the summed additive light without whitening dense groups or black ink.
                    half3 light = SAMPLE_SHAPE_LIGHT_TEXTURE(1, i.lightingUV).rgb;
                    half peak = max(light.r, max(light.g, light.b));
                    half amount = min(peak, _Bounce) * saturate(dot(ink.rgb, half3(1,1,1)) * 3);
                    half3 hue = light / max(.001, peak);
                    color = lerp(color, hue, amount) + hue * amount * .28;
                #endif
                // IMGUI presents the sampled RenderTexture directly to the display.
                #ifndef UNITY_COLORSPACE_GAMMA
                    // For victory, convert only after blending the VFX and fighters.
                    if (_Victory < .5) color = LinearToSRGB(saturate(color));
                #endif
                // Preserve the atlas's #211b2b outline during all hit flashes.
                if (_Flash > .5)
                {
                    half3 outline = half3(33,27,43) / 255.0;
                    half3 source = ink.rgb;
                    #ifndef UNITY_COLORSPACE_GAMMA
                        source = LinearToSRGB(source);
                    #endif
                    color = _Flash > 1.5 ? half3(1,1,1) : half3(141,229,255) / 255.0;
                    if (_Flash > 2.5) color = half3(255,220,83) / 255.0;
                    if (all(abs(source - outline) < .002)) color = outline;
                }
                return half4(color, ink.a * i.opacityFlip.x);
            }
            ENDHLSL
        }

        // Only Graphics.Blit may run these passes. Untagged passes also draw on sprites.
        // The transparent camera accumulates premultiplied RGB. IMGUI applies alpha itself.
        Pass
        {
            Name "StraightAlpha"
            Tags { "LightMode"="HyunjaStraightAlpha" }
            ZTest Always
            CGPROGRAM
            #pragma vertex vert_img
            #pragma fragment StraightAlpha
            #include "UnityCG.cginc"
            sampler2D _MainTex;
            float _Victory;
            half4 StraightAlpha(v2f_img i) : SV_Target
            {
                half4 c = tex2D(_MainTex, i.uv);
                c.rgb /= max(c.a, .001);
                #ifndef UNITY_COLORSPACE_GAMMA
                    if (_Victory > .5) c.rgb = LinearToGammaSpace(c.rgb);
                #endif
                return c;
            }
            ENDCG
        }

        // One texel per sprite pixel. Match the two flat shadow tones in lighting.js.
        Pass
        {
            Name "Footprint"
            Tags { "LightMode"="HyunjaFootprint" }
            ZTest Always
            CGPROGRAM
            #pragma vertex vert_img
            #pragma fragment Footprint
            #include "UnityCG.cginc"
            float4 _Cast;
            half4 Footprint(v2f_img i) : SV_Target
            {
                float2 p = i.uv * float2(32, 12) - float2(17, 6);
                float2 heel = p / float2(7, 2);
                float2 cast = (p - _Cast.xy) / float2(11, 3);
                half alpha = dot(heel, heel) <= 1 ? _Cast.z : dot(cast, cast) <= 1 ? _Cast.w : 0;
                // The blit writes to an sRGB target. Keep the display tint at #211b2b.
                float3 tint = float3(33, 27, 43) / 255.0;
                #ifndef UNITY_COLORSPACE_GAMMA
                    tint = float3(GammaToLinearSpaceExact(tint.r), GammaToLinearSpaceExact(tint.g),
                                  GammaToLinearSpaceExact(tint.b));
                #endif
                return half4(tint, alpha);
            }
            ENDCG
        }

        Pass
        {
            Name "Fence"
            Tags { "LightMode"="HyunjaFence" }
            ZTest Always
            CGPROGRAM
            #pragma vertex vert_img
            #pragma fragment Fence
            #include "UnityCG.cginc"
            sampler2D _MainTex;
            float4 _MainTex_TexelSize, _BoardBase, _BoardShade, _BoardLight, _BoardSpot;
            half4 Fence(v2f_img i) : SV_Target
            {
                half4 c = tex2D(_MainTex, i.uv);
                if (c.a == 0) return c;
                // IMGUI blends the board against Navy in display space.
                #ifndef UNITY_COLORSPACE_GAMMA
                    c.rgb = LinearToGammaSpace(c.rgb);
                #endif
                c.rgb = lerp(_BoardBase.rgb, c.rgb, _BoardBase.a);
                c.rgb = lerp(c.rgb, _BoardShade.rgb, _BoardShade.a);
                if (_BoardLight.a > 0)
                {
                    float2 p = float2(i.uv.x, 1-i.uv.y) * _MainTex_TexelSize.zw * _BoardSpot.z;
                    float d = length(p - _BoardSpot.xy) * _BoardSpot.w;
                    // Same four concentric discs as ArenaScreen.DrawSpotlight.
                    for (int n = 1; n <= 4; n++)
                        c.rgb = lerp(c.rgb, _BoardLight.rgb, _BoardLight.a * saturate(18.5 + 20*n - d));
                }
                #ifndef UNITY_COLORSPACE_GAMMA
                    c.rgb = GammaToLinearSpace(c.rgb);
                #endif
                return c;
            }
            ENDCG
        }
    }
}
