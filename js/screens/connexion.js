// Écran de connexion (e-mail + mot de passe ; comptes créés dans Supabase)

import { el, errMsg } from "../util.js";
import { btn, field, input, erreur } from "../ui.js";
import { connexion, motDePasseOublie } from "../supa.js";

export function connexionScreen(message = null) {
  const f = { email: "", mdp: "" };
  const msg = el("div", message ? erreur(message) : null);
  const valider = btn("Se connecter", { type: "submit" });
  const form = el("form.login", {
    onsubmit: async (e) => {
      e.preventDefault();
      msg.replaceChildren();
      valider.disabled = true;
      try {
        await connexion(f.email.trim(), f.mdp);
      } catch (err) {
        msg.replaceChildren(erreur(/invalid/i.test(errMsg(err)) ? "E-mail ou mot de passe incorrect." : errMsg(err)));
        valider.disabled = false;
      }
    },
  }, [
    el("div.login__logo", "€"),
    el("h1", "Compta-Budget"),
    el("p.sub", "Connecte-toi pour retrouver tes comptes."),
    field("E-mail", input("", (v) => (f.email = v), { type: "email", autocomplete: "email", required: true })),
    field("Mot de passe", input("", (v) => (f.mdp = v), { type: "password", autocomplete: "current-password", required: true })),
    msg,
    valider,
    el("button.lien", { type: "button", onclick: async () => {
      msg.replaceChildren();
      if (!/.+@.+\..+/.test(f.email.trim())) return msg.replaceChildren(erreur("Saisis d'abord ton e-mail ci-dessus, puis clique à nouveau sur « Mot de passe oublié ? »."));
      try {
        await motDePasseOublie(f.email.trim());
        msg.replaceChildren(el("div.banner.banner--ok", `E-mail envoyé à ${f.email.trim()} (s'il correspond à un compte). Ouvre le lien qu'il contient sur cet appareil, dans l'heure. Pense à regarder dans les indésirables.`));
      } catch (err) {
        msg.replaceChildren(erreur(/rate|limit|seconds/i.test(errMsg(err)) ? "Trop de demandes : attends quelques minutes avant de réessayer." : errMsg(err)));
      }
    } }, "Mot de passe oublié ?"),
  ]);
  return el("div.login-wrap", form);
}
