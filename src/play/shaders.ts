/**
 * The drawing programs for a Play scene. Positions are in the place's picture: its height is 1,
 * x runs right and rows run down. Colours stay as they are stored in the pictures; multiplying
 * them is the same as changing the light, so nothing needs converting back and forth.
 */

const COMMON = /* glsl */ `
uniform vec4 uView;       // middle x, middle row, width, height
uniform float uTime;
uniform vec3 uGrade;      // the sky's tint and brightness
uniform float uSaturation;
uniform vec4 uFog;        // colour, amount
`;

const TO_SCREEN = /* glsl */ `
vec4 toScreen(vec2 p) {
  return vec4((p.x - uView.x) / uView.z * 2.0, (uView.y - p.y) / uView.w * 2.0, 0.0, 1.0);
}
`;

const NOISE = /* glsl */ `
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;

const COLOUR = /* glsl */ `
vec3 skyGrade(vec3 c) {
  c *= uGrade;
  return mix(vec3(dot(c, vec3(0.299, 0.587, 0.114))), c, uSaturation);
}
`;

/**
 * The place, day and night mixed. The ground slides as the view moves; the rest stays put. Stepping
 * up to someone is `unstepped` in stepUp.ts: the ground comes closer, the wall behind it hardly.
 */
const PLACE = /* glsl */ `
uniform sampler2D uDay;
uniform sampler2D uNight;
uniform float uNightMix;
uniform float uWidth;
uniform float uPan;       // how far the view is from the middle, times how far the ground slides
uniform float uFrom;      // where the ground begins
uniform float uHorizon;
uniform vec2 uPlaceSize;  // pixels
uniform vec3 uStep;       // where we have stepped to, how far, and how much higher our eyes are
float nearnessOf(float row) { return clamp((row - uFrom) / (1.0 - uFrom), 0.0, 1.4); }
vec2 unstep(vec2 p) {
  if (uStep.y <= 0.0001) return p;
  float below = p.y - uHorizon;
  float wall = max(0.05, 1.0 / max(0.0001, uFrom - uHorizon) - uStep.y);
  float away = min((1.0 + uStep.z) / max(0.0001, below), wall);
  float row = away >= wall ? (below * wall - uStep.z) / (wall + uStep.y) : 1.0 / (away + uStep.y);
  return vec2(uStep.x + (p.x - uStep.x) * away / (away + uStep.y), uHorizon + row);
}
vec2 slidUv(vec2 p) { return vec2((p.x + uPan * nearnessOf(p.y)) / uWidth, p.y); }
vec2 placeUv(vec2 p) { return slidUv(unstep(p)); }
vec3 placeAt(vec2 uv, float lod) {
  if (uNightMix >= 0.999) return textureLod(uNight, uv, lod).rgb;
  vec3 day = textureLod(uDay, uv, lod).rgb;
  return uNightMix <= 0.001 ? day : mix(day, textureLod(uNight, uv, lod).rgb, uNightMix);
}
vec3 placeSoft(vec2 uv, float lod) {
  vec3 sum = vec3(0.0);
  vec2 reach = exp2(lod) / uPlaceSize * 1.15;
  // Around a spiral, each a little soft already, so a light far behind becomes an even disc.
  for (int i = 0; i < 12; i++) {
    float turn = float(i) * 2.39996;
    sum += placeAt(uv + reach * sqrt((float(i) + 0.5) / 12.0) * vec2(cos(turn), sin(turn)), max(0.0, lod - 1.2));
  }
  return sum / 12.0;
}
`;

/** The whole screen: up close, the place goes on past the edges of its picture. */
export const placeVertex = /* glsl */ `
${COMMON}
varying vec2 vPos;
${TO_SCREEN}
void main() {
  vPos = uView.xy + (position.xy - 0.5) * uView.zw;
  gl_Position = toScreen(vPos);
}
`;

export const placeFragment = /* glsl */ `
${COMMON}
${NOISE}
${COLOUR}
${PLACE}
uniform float uSoft;      // how far out of focus the background is
uniform float uSharpLod;  // the picture's own detail at this size on screen
varying vec2 vPos;
void main() {
  vec2 p = unstep(vPos);
  vec2 uv = slidUv(p);
  float soft = uSoft * (1.0 - 0.85 * nearnessOf(p.y));
  vec3 c = soft > 0.05 ? placeSoft(uv, uSharpLod + soft) : placeAt(uv, uSharpLod);
  c = skyGrade(c);
  if (uFog.a > 0.001) {
    float drift = noise(vec2(p.x * 2.2 - uTime * 0.035, p.y * 5.0 + uTime * 0.01));
    drift = 0.6 * drift + 0.4 * noise(vec2(p.x * 5.3 + uTime * 0.05, p.y * 9.0));
    float far = 1.0 - 0.8 * nearnessOf(p.y);
    c = mix(c, uFog.rgb, clamp(uFog.a * far * (0.72 + 0.56 * drift), 0.0, 0.94));
  }
  gl_FragColor = vec4(c, 1.0);
}
`;

/** A person's quad. It bends a little from the feet up, which reads as breathing. */
export const figureVertex = /* glsl */ `
${COMMON}
uniform vec4 uRect;       // left, top, width, height
uniform vec2 uSway;       // lean at the head, and rise, as shares of their height
uniform float uFlip;
uniform float uMargin;    // room around the picture for its blurred edge, as a share of it
varying vec2 vUv;
varying vec2 vPos;
${TO_SCREEN}
void main() {
  vec2 at = position.xy * (1.0 + 2.0 * uMargin) - uMargin;
  float up = max(0.0, 1.0 - at.y);
  vPos = uRect.xy + at * uRect.zw;
  vPos.x += uSway.x * up * up * uRect.w;
  vPos.y -= uSway.y * up * uRect.w;
  vUv = vec2(uFlip > 0.5 ? 1.0 - at.x : at.x, at.y);
  gl_Position = toScreen(vPos);
}
`;

const LIT = /* glsl */ `
uniform vec3 uGain;       // the place's light where they stand
uniform float uLean;      // which side of them it comes from
uniform vec3 uBlack;      // how dark the place's shadows are
uniform float uFade;
uniform float uHaze;      // how much of the fog is in front of them
uniform float uVivid;     // how strong their colours are in this light
/** \`side\` is which way this bit of them faces, -1 left to 1 right; \`rim\` is 1 at the outline. */
vec3 litBy(vec3 c, vec3 around, float side, float rim, float up) {
  c = mix(vec3(dot(c, vec3(0.299, 0.587, 0.114))), c, uVivid) * uGain;
  c *= 1.0 + clamp(uLean, -0.7, 0.7) * side * 0.5;
  c *= mix(0.8, 1.0, smoothstep(0.0, 0.4, up));
  c = uBlack + c * (1.0 - uBlack);
  float toLight = 0.55 + 0.45 * clamp(side * sign(uLean) * min(1.0, abs(uLean) * 3.0), -1.0, 1.0);
  c = 1.0 - (1.0 - c) * (1.0 - around * rim * toLight * 0.42);
  c = skyGrade(c);
  return mix(c, uFog.rgb, clamp(uFog.a * uHaze, 0.0, 0.8));
}
`;

/** A clip with the flat colour behind the person taken out of it, ready to lay over something. */
const KEYED = /* glsl */ `
vec2 chroma(vec3 c) {
  return vec2(-0.168736 * c.r - 0.331264 * c.g + 0.5 * c.b, 0.5 * c.r - 0.418688 * c.g - 0.081312 * c.b);
}
float solidAt(sampler2D clip, vec2 uv, vec3 backing) {
  return smoothstep(0.13, 0.24, distance(chroma(texture2D(clip, uv).rgb), chroma(backing)));
}
/** How much greener something is than it is anything else (or bluer, or more magenta), as the backing is. */
float likeIt(vec3 c, vec3 own) {
  vec3 low = mix(vec3(1.0), c, own);
  vec3 high = c * (1.0 - own);
  return min(low.r, min(low.g, low.b)) - max(high.r, max(high.g, high.b));
}
vec4 keyed(sampler2D clip, vec2 uv, vec3 backing, mat4 tones) {
  vec2 px = 1.0 / vec2(textureSize(clip, 0));
  vec3 c = clamp((tones * vec4(texture2D(clip, uv).rgb, 1.0)).rgb, 0.0, 1.0);
  float a = solidAt(clip, uv, backing);
  // Video blurs colour across the outline, so the edge is the least solid of its neighbours.
  float across = min(solidAt(clip, uv + vec2(px.x, 0.0), backing), solidAt(clip, uv - vec2(px.x, 0.0), backing));
  float down = min(solidAt(clip, uv + vec2(0.0, px.y), backing), solidAt(clip, uv - vec2(0.0, px.y), backing));
  a = min(a, 0.35 + 0.65 * min(across, down));
  // The backing shines through thin hair and reflects off skin. All of it is taken out again, and
  // where it was much, the place shows through instead. Blue jeans in front of green stay as they are.
  vec3 was = clamp((tones * vec4(backing, 1.0)).rgb, 0.0, 1.0);
  vec3 own = step(0.5 * max(was.r, max(was.g, was.b)), was);
  float through = clamp(likeIt(c, own) / max(0.05, likeIt(was, own)), 0.0, 1.0);
  c = max(c - through * was, 0.0);
  return vec4(c * a, a * (1.0 - smoothstep(0.2, 1.0, through)));
}
`;

/**
 * Someone from a see-through picture, with up to two clips of them laid over it: one that goes on all
 * the time, and one that comes up over that while they talk.
 */
export const figureFragment = /* glsl */ `
${COMMON}
${COLOUR}
${PLACE}
${LIT}
${KEYED}
uniform sampler2D uRest;
uniform vec4 uRestLaid;   // where the picture lies in the clip's frame: left, top, width, height
uniform vec3 uRestBacking;
uniform mat4 uRestTones;  // what brings the clip's colours back to the picture's
uniform float uRestShown;
uniform sampler2D uTalk;
uniform vec4 uTalkLaid;
uniform vec3 uTalkBacking;
uniform mat4 uTalkTones;
uniform float uTalkShown;
uniform sampler2D uMap;
uniform vec2 uMapSize;
uniform float uLod;
uniform float uFlip;
uniform float uBlur;      // out of focus: this many halvings of its detail
uniform float uSpan;      // how much of their height the picture shows, from the top
uniform float uFoot;      // it runs out softly at the bottom, over this share of it
varying vec2 vUv;
varying vec2 vPos;
vec4 blurred(float lod) {
  vec4 sum = vec4(0.0);
  vec2 reach = exp2(lod) / uMapSize * 1.15;
  for (int i = 0; i < 10; i++) {
    float turn = float(i) * 2.39996;
    vec2 uv = vUv + reach * sqrt((float(i) + 0.5) / 10.0) * vec2(cos(turn), sin(turn));
    vec2 inside = step(vec2(0.0), uv) * step(uv, vec2(1.0));
    sum += textureLod(uMap, uv, max(0.0, lod - 1.2)) * inside.x * inside.y;
  }
  return sum / 10.0;
}
vec4 laidOver(vec4 t, sampler2D clip, vec4 laid, vec3 backing, mat4 tones, float shown) {
  if (shown <= 0.0) return t;
  vec2 uv = laid.xy + vUv * laid.zw;
  // It runs out softly at its sides and its foot, where the picture goes on. Above it there is only air.
  float inside = smoothstep(0.0, 0.08, min(uv.x, 1.0 - uv.x)) * smoothstep(0.0, 0.1, 1.0 - uv.y) * step(0.0, uv.y);
  return inside > 0.0 ? mix(t, keyed(clip, uv, backing, tones), inside * shown) : t;
}
void main() {
  vec4 t = uBlur > 0.05 ? blurred(uLod + uBlur) : textureLod(uMap, vUv, uLod);
  t = laidOver(t, uRest, uRestLaid, uRestBacking, uRestTones, uRestShown);
  t = laidOver(t, uTalk, uTalkLaid, uTalkBacking, uTalkTones, uTalkShown);
  float a = uBlur > 0.05 ? t.a : smoothstep(0.08, 0.94, t.a);
  if (uFoot > 0.0) a *= clamp((1.0 - vUv.y) / uFoot, 0.0, 1.0);
  if (a * uFade < 0.004) discard;
  vec3 c = t.rgb / max(t.a, 0.004);
  // Which way the body faces here, from how the soft outline falls away.
  float soft = max(uLod, log2(uMapSize.y / (48.0 * uSpan)));
  float dx = exp2(soft) / uMapSize.x;
  float side = (textureLod(uMap, vUv - vec2(dx, 0.0), soft).a - textureLod(uMap, vUv + vec2(dx, 0.0), soft).a);
  if (uFlip > 0.5) side = -side;
  float inner = textureLod(uMap, vUv, max(uLod, log2(uMapSize.y / (110.0 * uSpan)))).a;
  float rim = pow(clamp(1.0 - inner, 0.0, 1.0), 1.3);
  vec3 around = placeAt(placeUv(vPos), log2(uPlaceSize.y / 14.0));
  c = litBy(c, around, clamp(side * 1.6, -1.0, 1.0), rim, 1.0 - vUv.y * uSpan);
  gl_FragColor = vec4(c * a, a) * uFade;
}
`;

/** Someone moving, from a clip in front of a flat colour. */
export const clipFragment = /* glsl */ `
${COMMON}
${COLOUR}
${PLACE}
${LIT}
${KEYED}
uniform sampler2D uMap;
uniform vec3 uBacking;
uniform mat4 uTones;
uniform float uFlip;
varying vec2 vUv;
varying vec2 vPos;
void main() {
  vec4 t = keyed(uMap, vUv, uBacking, uTones);
  float a = t.a;
  if (a * uFade < 0.01) discard;
  vec3 c = t.rgb / max(a, 0.004);
  vec2 far = 9.0 / vec2(textureSize(uMap, 0));
  float left = solidAt(uMap, vUv - vec2(far.x, 0.0), uBacking);
  float right = solidAt(uMap, vUv + vec2(far.x, 0.0), uBacking);
  float side = clamp(left - right, -1.0, 1.0);
  if (uFlip > 0.5) side = -side;
  float ends = solidAt(uMap, vUv - vec2(0.0, far.y), uBacking) + solidAt(uMap, vUv + vec2(0.0, far.y), uBacking);
  float rim = 1.0 - min(1.0, (left + right + ends) * 0.25);
  vec3 around = placeAt(placeUv(vPos), log2(uPlaceSize.y / 14.0));
  c = litBy(c, around, side, rim, 1.0 - vUv.y);
  gl_FragColor = vec4(c * a, a) * uFade;
}
`;

/** Someone known only from a portrait: their head and shoulders at the right height, fading out. */
export const bustFragment = /* glsl */ `
${COMMON}
${COLOUR}
${PLACE}
${LIT}
uniform sampler2D uMap;
uniform float uLod;
uniform float uBlur;
varying vec2 vUv;
varying vec2 vPos;
void main() {
  vec3 c = textureLod(uMap, vUv, uLod + uBlur).rgb;
  vec2 d = (vUv - vec2(0.5, 0.44)) / vec2(0.5, 0.56);
  float a = (1.0 - smoothstep(0.62, 1.0, length(d))) * uFade;
  if (a < 0.004) discard;
  vec3 around = placeAt(placeUv(vPos), log2(uPlaceSize.y / 14.0));
  c = litBy(c, around, 0.0, 0.0, 1.0);
  gl_FragColor = vec4(c * a, a);
}
`;

export const shadowVertex = /* glsl */ `
${COMMON}
uniform vec4 uRect;
varying vec2 vUv;
${TO_SCREEN}
void main() {
  vUv = position.xy;
  gl_Position = toScreen(uRect.xy + position.xy * uRect.zw);
}
`;

/**
 * The dark where someone meets the ground: a tight one under each shoe, where that shoe is, and
 * a wide faint one around both that leans away from the light. Measured in their own heights.
 */
export const shadowFragment = /* glsl */ `
${COMMON}
uniform vec2 uQuad;       // this quad's width and height
uniform vec4 uSoles[3];   // each shoe: middle, half its width, its row, how dark (0 for none)
uniform float uFade;
uniform float uLean;
uniform float uStrength;
varying vec2 vUv;
void main() {
  vec2 p = vUv * uQuad;
  float light = 1.0;
  for (int i = 0; i < 3; i++) {
    vec4 s = uSoles[i];
    if (s.w <= 0.0) continue;
    vec2 d = p - s.xz;
    float tight = length(vec2(d.x / (s.y + 0.014), (d.y + 0.002) / (0.011 + s.y * 0.17)));
    float soft = length(vec2((d.x + uLean * 0.05) / (s.y + 0.1), d.y / (0.026 + s.y * 0.34)));
    light *= 1.0 - 0.8 * s.w * smoothstep(1.0, 0.25, tight);
    light *= 1.0 - 0.46 * s.w * pow(max(0.0, 1.0 - soft), 1.3);
  }
  float a = (1.0 - light) * uStrength * uFade * (1.0 - uFog.a * 0.5);
  gl_FragColor = vec4(0.0, 0.0, 0.0, a);
}
`;

/** Whatever stands closest to us: a railing, some barrels. A little out of focus. */
export const frontFragment = /* glsl */ `
${COMMON}
${COLOUR}
uniform sampler2D uMap;
uniform float uLod;
uniform vec2 uMapSize;
uniform float uHalf;      // which half of the picture this corner is: 0 left, 0.5 right
uniform vec3 uGain;
uniform vec3 uBlack;
uniform float uFade;
varying vec2 vUv;
void main() {
  vec2 uv = vec2(uHalf + vUv.x * 0.5, vUv.y);
  vec2 step = exp2(uLod) / uMapSize * 0.9;
  vec4 t = textureLod(uMap, uv, uLod) * 2.0;
  t += textureLod(uMap, uv + step * vec2(1.0, 0.35), uLod) + textureLod(uMap, uv + step * vec2(-0.35, 1.0), uLod);
  t += textureLod(uMap, uv + step * vec2(-1.0, -0.35), uLod) + textureLod(uMap, uv + step * vec2(0.35, -1.0), uLod);
  t /= 6.0;
  if (t.a * uFade < 0.004) discard;
  vec3 c = t.rgb / max(t.a, 0.004);
  c = uBlack + c * uGain * 0.82 * (1.0 - uBlack);
  c = skyGrade(c);
  gl_FragColor = vec4(c * t.a, t.a) * uFade;
}
`;

/** Covers the whole screen, whatever the view shows. */
export const screenVertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy;
  gl_Position = vec4(position.x * 2.0 - 1.0, 1.0 - position.y * 2.0, 0.0, 1.0);
}
`;

export const weatherFragment = /* glsl */ `
${COMMON}
${NOISE}
uniform float uRain;
uniform float uSnow;
uniform float uAspect;
uniform vec3 uGlow;       // the place's own light, which rain and snow catch
varying vec2 vUv;
float streaks(vec2 p, float scale, float speed, float seed) {
  p = vec2(p.x + p.y * 0.07, p.y) * vec2(scale, scale * 0.085);
  p.y -= uTime * speed * (0.9 + 0.2 * hash(vec2(floor(p.x), seed)));
  vec2 cell = floor(p);
  vec2 f = fract(p);
  float r = hash(cell + seed);
  float x = abs(f.x - 0.5 - (r - 0.5) * 0.6);
  float line = smoothstep(0.055, 0.0, x) * smoothstep(0.0, 0.25, f.y) * smoothstep(1.0, 0.55, f.y);
  return line * step(0.55, r);
}
float flakes(vec2 p, float scale, float speed, float seed) {
  p *= scale;
  p.y -= uTime * speed;
  p.x += sin(uTime * 0.5 + p.y * 0.6 + seed) * 0.35;
  vec2 cell = floor(p);
  vec2 at = vec2(hash(cell + seed), hash(cell + seed + 7.3)) * 0.7 + 0.15;
  float size = 0.05 + 0.09 * hash(cell + seed + 3.1);
  return smoothstep(size, size * 0.25, distance(fract(p), at)) * step(0.4, hash(cell + seed + 1.7));
}
void main() {
  vec2 p = vec2(vUv.x * uAspect, vUv.y);
  float a = 0.0;
  if (uRain > 0.001) {
    a += streaks(p, 34.0, 1.9, 1.0) * 0.32 + streaks(p, 62.0, 2.6, 4.0) * 0.2 + streaks(p, 105.0, 3.2, 9.0) * 0.12;
    a *= uRain;
  }
  if (uSnow > 0.001) {
    a += (flakes(p, 7.0, 0.55, 2.0) * 0.8 + flakes(p, 13.0, 0.7, 5.0) * 0.65 + flakes(p, 24.0, 0.9, 11.0) * 0.45) * uSnow;
  }
  gl_FragColor = vec4(uGlow * a, a);
}
`;

/** Film grain and a slight darkening at the edges, over everything, so it all reads as one photo. */
export const finishFragment = /* glsl */ `
${NOISE}
uniform float uGrainSeed;
uniform float uAspect;
uniform float uGrain;
varying vec2 vUv;
void main() {
  vec2 d = (vUv - vec2(0.5, 0.46)) * vec2(min(uAspect, 1.5), 1.0);
  float edge = 1.0 - smoothstep(0.42, 1.05, length(d)) * 0.34;
  float grain = (hash(gl_FragCoord.xy * 0.7311 + uGrainSeed) + hash(gl_FragCoord.yx * 0.5177 + uGrainSeed * 1.7) - 1.0) * uGrain;
  gl_FragColor = vec4(vec3(0.5 * edge + grain), 1.0);
}
`;
