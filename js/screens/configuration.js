// Écran affiché tant que js/config.js n'est pas rempli

import { el } from "../util.js";
import { screen, box } from "../ui.js";

export function configurationScreen() {
  return screen("Configuration requise", {
    sub: "L'appli n'est pas encore reliée à sa base de données Supabase.",
    children: [
      box([
        el("ol.steps", [
          el("li", "Crée le projet Supabase et exécute supabase/schema.sql (voir README)."),
          el("li", ["Renseigne l'URL du projet et la clé « anon » dans ", el("code", "js/config.js"), "."]),
          el("li", "Recharge la page."),
        ]),
      ]),
    ],
  });
}
