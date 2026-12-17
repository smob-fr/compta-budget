// Écran provisoire pour les fonctions des étapes suivantes

import { el } from "../util.js";
import { screen, box } from "../ui.js";

export function placeholderScreen(titre, texte) {
  return screen(titre, { children: [box(el("p.sub", texte))] });
}
