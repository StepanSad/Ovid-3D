import * as THREE from 'three';

export const PageCurlShader = {
  uniforms: {
    uMapFront: { value: null },
    uMapBack: { value: null },
    uC: { value: new THREE.Vector2(1.30, -0.875) },
    uP: { value: new THREE.Vector2(1.30, -0.875) },
    uPageHeight: { value: 1.75 },
    uR0: { value: 0.03 },
    uConeK: { value: 0.015 },
  },

  vertexShaderChunk: /* glsl */ `
    uniform vec2 uC;
    uniform vec2 uP;
    uniform float uPageHeight;
    uniform float uR0;
    uniform float uConeK;

    varying vec2 vCurlUv;
    varying vec3 vTransformedNormal;

    #define PI 3.141592653589793

    // Книжка нахилена до камери, а стіл горизонтальний і стоїть під її нижнім краєм. Частина аркуша, що під час
    // перегортання виходить нижче нижнього краю книжки (наприклад, коли тягнеш за верхній кут), лишалась би в площині
    // сторінки, тобто опинилась би під поверхнею столу. Тому вона загинається по краю й лягає на стіл:
    // спершу плавною дугою радіуса DESK_DRAPE_R, далі рівно вздовж столу (довжина аркуша не змінюється).
    // DESK_EDGE_Y — нижній край сторінки, DESK_TURN — кут між площиною сторінки й столом.
    vec3 drapeOverDeskEdge(vec3 p) {
      float s = DESK_EDGE_Y - p.y;
      if (s <= 0.0) return p;

      float arc = DESK_DRAPE_R * DESK_TURN;
      float dy;
      float dz;
      if (s < arc) {
        float a = s / DESK_DRAPE_R;
        dy = -DESK_DRAPE_R * sin(a);
        dz = DESK_DRAPE_R * (1.0 - cos(a));
      } else {
        float t = s - arc;
        dy = -DESK_DRAPE_R * sin(DESK_TURN) - t * cos(DESK_TURN);
        dz = DESK_DRAPE_R * (1.0 - cos(DESK_TURN)) + t * sin(DESK_TURN);
      }
      return vec3(p.x, DESK_EDGE_Y + dy, p.z + dz);
    }

    vec3 applyBisectorPageCurl(vec3 pos, inout vec3 vNorm, vec2 uvCoord) {
      vCurlUv = uvCoord;

      vec2 V = uC - uP;
      float vLen = length(V);

      if (vLen < 0.002) {
        vNorm = vec3(0.0, 0.0, 1.0);
        vTransformedNormal = normalize(normalMatrix * vNorm);
        return vec3(pos.xy, 0.0006);
      }

      vec2 V_dir = V / vLen;
      vec2 M = (uC + uP) * 0.5;

      float d = dot(pos.xy - M, V_dir);
      float progressRatio = clamp(abs(uP.x - uC.x) / (2.0 * max(abs(uC.x), 0.001)), 0.0, 1.0);
      // Мікропіднесення рятує від z-fighting зі статичними сторінками. Коли аркуш уже лежить (progressRatio → 1), він має
      // збігатися зі статичною сторінкою до пікселя, тож піднесення зникає (поверх сторінки аркуш утримує polygonOffset).
      float restFade = 1.0 - smoothstep(0.985, 1.0, progressRatio);
      float microElevationRight = 0.0007 * (1.0 - progressRatio);
      float microElevationLeft = 0.0007 * progressRatio * restFade;

      if (d <= 0.0) {
        vNorm = vec3(0.0, 0.0, 1.0);
        vTransformedNormal = normalize(normalMatrix * vNorm);
        return vec3(pos.xy, microElevationRight);
      }

      float coneFade = 1.0 - smoothstep(0.35, 0.85, progressRatio);
      float flattenZ = 1.0 - smoothstep(0.70, 0.99, progressRatio);

      float distFromCornerY = abs(pos.y - uC.y);
      float R = max(uR0 + distFromCornerY * (uConeK * coneFade), 0.00005);
      float arcLength = PI * R;

      float x_curled = 0.0;
      float z_curled = 0.0;
      vec3 objectNormal = vec3(0.0, 0.0, 1.0);

      if (d <= arcLength) {
        float theta = d / R;
        x_curled = R * sin(theta);
        z_curled = R * (1.0 - cos(theta)) * max(flattenZ, 0.01) + microElevationRight;
        objectNormal = vec3(V_dir.x * sin(theta), V_dir.y * sin(theta), cos(theta));
      } else {
        float d_flat = d - arcLength;
        x_curled = -d_flat;
        float flapAirHeight = exp(-d_flat * 2.2);
        z_curled = 2.0 * R * flapAirHeight * flattenZ + microElevationLeft;
        objectNormal = vec3(0.0, 0.0, -1.0);
      }

      vec3 curledPos;
      curledPos.xy = pos.xy - (d * V_dir) + (x_curled * V_dir);
      curledPos.z = z_curled;

      vNorm = objectNormal;
      vTransformedNormal = normalize(normalMatrix * objectNormal);

      return curledPos;
    }
  `,

  fragmentShaderChunk: /* glsl */ `
    uniform sampler2D uMapFront;
    uniform sampler2D uMapBack;
    varying vec2 vCurlUv;
    varying vec3 vTransformedNormal;

    vec4 sampleTwoSidedPage(vec2 uv) {
      if (gl_FrontFacing) {
        return texture2D(uMapFront, uv);
      } else {
        return texture2D(uMapBack, vec2(1.0 - uv.x, uv.y));
      }
    }
  `,
};

export default PageCurlShader;
