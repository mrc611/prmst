import type { LaserSceneManager, LaserTelemetry } from './LaserSceneManager';
import type { LaserPartId } from '../data/laserData';

let scene: LaserSceneManager | null = null;
let telemetryListener: ((t: LaserTelemetry) => void) | null = null;

export function registerScene(instance: LaserSceneManager | null) {
  scene = instance;
}

export function getScene() {
  return scene;
}

export function publishTelemetry(t: LaserTelemetry) {
  telemetryListener?.(t);
}

export function subscribeTelemetry(fn: (t: LaserTelemetry) => void) {
  telemetryListener = fn;
  return () => {
    if (telemetryListener === fn) telemetryListener = null;
  };
}

export function sceneOrbit(on: boolean) {
  scene?.setFreeOrbit(on);
}

export function sceneZoom(delta: number) {
  scene?.nudgeZoom(delta);
}

export function sceneReset() {
  scene?.resetOrbitView();
}

export function sceneHover(part: LaserPartId) {
  scene?.setHoveredPart(part);
}
