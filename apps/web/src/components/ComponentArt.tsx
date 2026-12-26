import type { Definition } from "@systemarch/domain";
import { cardScene, sceneSvg, skinOf, skinScene } from "@systemarch/interchange/render";
import type { Skin } from "@systemarch/interchange/render";
import type { VisualEntry } from "@systemarch/local-http";
import type { Theme } from "../lib/theme.js";
import { useVisuals, visualColors, visualKey } from "../features/exchange/visuals.js";

type Described = Pick<Definition, "id" | "category" | "provenance" | "visualRef">;

/** The look of a component, the same in the world, on cards and in lists. */
export const componentSkin = (definition: Described | undefined, visual?: VisualEntry): Skin => skinOf({
  category: definition?.category ?? "Structure", definitionId: definition?.id, derivedFrom: definition?.provenance.derivedFrom?.definitionId,
  visual: visual && { silhouette: visual.silhouette, colors: visualColors(visual) },
});

const images = new Map<string, string>();
function image(key: string, draw: () => string) {
  let url = images.get(key);
  if (!url) images.set(key, url = `data:image/svg+xml,${encodeURIComponent(draw())}`);
  return url;
}
export const skinImage = (skin: Skin) => image(skin.id, () => sceneSvg(skinScene(skin, 96)));
export const cardImage = (category: string, skin: Skin, theme: Theme) => image(`card ${theme} ${category} ${skin.accent}`, () => sceneSvg(cardScene(category, skin.accent, theme)));

/** A small picture of a component. The name always stands next to it, so it has no text of its own. */
export function ComponentArt({ definition, size = 40 }: { definition?: Described; size?: number }) {
  const visuals = useVisuals();
  return <img src={skinImage(componentSkin(definition, definition && visuals.get(visualKey(definition.visualRef))))} alt="" width={size} height={size} draggable={false} />;
}
