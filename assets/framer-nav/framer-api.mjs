import "./motion-api.mjs";
import { R } from "./framer.DOHgWCe1.mjs";

R();

export {
  at as useLocaleInfo, b as addPropertyControls, C as cx, ct as useSVGTemplate,
  d as Link, g as RenderTarget, it as useLocaleCode, j as getFonts, l as Instance,
  lt as useVariantState, Q as useComponentViewport, r as ControlType,
  t as ComponentViewportProvider, U as patchBorderRadiusScaleCorrector, ut as withCSS,
  v as SmartComponentScopedContainer, w as fontStore, y as addFonts, Z as useActiveVariantCallback,
  _ as RichText
} from "./framer.DOHgWCe1.mjs";
export { motion } from "./motion-api.mjs";

export function getFontsFromSharedStyle(style) {
  return style.fonts || [];
}

export function forwardLoader(component, props, context) {
  return component.loader?.load?.(props, context);
}

export function runTasksWithYield(tasks) {
  return Promise.all(tasks.map(task => task()));
}
