import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

// Sample the resolved, tone-mapped image. Keep the existing MSAA and showroom
// colour management, and spend no frames on grain while the camera is idle.
export class CameraFinish {
  private image = new THREE.FramebufferTexture(1, 1);
  private uniforms = {
    frame: { value: this.image },
    resolution: { value: new THREE.Vector2() },
    travel: { value: new THREE.Vector2() },
    horizon: { value: .5 },
    seed: { value: 0 },
    limit: { value: 0 },
  };
  private shader = new THREE.ShaderMaterial({
    uniforms: this.uniforms, depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0., 1.);
      }
    `,
    fragmentShader: `
      uniform sampler2D frame;
      uniform vec2 resolution, travel;
      uniform float seed, horizon, limit;
      varying vec2 vUv;
      float hash(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973));
        p3 += dot(p3, p3.yxz + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }
      void main() {
        vec3 c = texture2D(frame, vUv).rgb;
        if (limit > 0.) {
          vec2 offset = vUv - vec2(.5, horizon);
          // The near ribs sweep past faster than the centre of the frame.
          float nearWall = smoothstep(.29, .5, abs(offset.x));
          vec2 velocity = offset * travel.x * (1. + nearWall) + vec2(0., travel.y);
          float extent = length(velocity * resolution);
          vec2 tap = velocity * min(1., limit * (.6 + .4 * nearWall) / max(extent, .001)) * .25;
          c = (c * 3. + 2. * (texture2D(frame, vUv + tap).rgb + texture2D(frame, vUv - tap).rgb)
               + texture2D(frame, vUv + tap * 2.).rgb + texture2D(frame, vUv - tap * 2.).rgb) / 9.;
        }
        // Zero-mean, monochrome triangular grain, softer at the tonal extremes.
        vec2 p = gl_FragCoord.xy + seed;
        float grain = hash(p) - hash(p.yx + 73.31);
        float luma = dot(c, vec3(.2126, .7152, .0722));
        c += grain * (.012 + .017 * 4. * luma * (1. - luma));
        gl_FragColor = vec4(c, 1.);
      }
    `,
  });
  private quad = new FullScreenQuad(this.shader);
  private previousDepth = 0;
  private previousHorizon = 0;

  render(renderer: THREE.WebGLRenderer, depth: number, horizon: number, dt: number, moving: boolean) {
    const u = this.uniforms;
    const { width, height } = renderer.domElement;
    if (width !== u.resolution.value.x || height !== u.resolution.value.y) {
      this.image.dispose();
      this.image = new THREE.FramebufferTexture(width, height);
      this.image.minFilter = this.image.magFilter = THREE.LinearFilter;
      u.frame.value = this.image;
      u.resolution.value.set(width, height);
      this.previousDepth = 0;
    }

    const blur = moving && this.previousDepth > 0 && this.previousDepth !== depth;
    u.limit.value = blur ? 5 * renderer.getPixelRatio() : 0;
    if (blur) {
      u.travel.value.set(1 - depth / this.previousDepth, horizon - this.previousHorizon)
        .multiplyScalar(.008 / Math.max(dt, .004));
      u.seed.value = (u.seed.value + 17) % 257;
    }
    u.horizon.value = this.previousHorizon = horizon;
    this.previousDepth = depth;

    renderer.copyFramebufferToTexture(this.image);
    this.quad.render(renderer);
  }

  dispose() {
    this.image.dispose();
    this.shader.dispose();
    this.quad.dispose();
  }
}
