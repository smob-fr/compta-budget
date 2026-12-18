// Paramètres › Comptes : liste et fiche d'un compte (solde de départ, import, membres)

import { el, fmtCents, fmtDate, parseCents, centsToInput, errMsg, toast } from "../util.js";
import { screen, btn, box, field, input, select, checkbox, erreur } from "../ui.js";
import { listComptes, getCompte, saveCompte, deleteCompte, membresCompte, ajouterMembre, changerRoleMembre, retirerMembre, nbOperations, ecriture, TYPES } from "../db.js";
import { session } from "../supa.js";
import { exporterJSON } from "../sauvegarde.js";
import { navigate } from "../router.js";

export async function comptesScreen() {
  const comptes = await listComptes();
  return screen("Comptes", {
    back: true,
    actions: [btn("+ Ajouter", { variant: "ghost", onClick: () => navigate("/comptes/nouveau") })],
    children: [el("div.list", comptes.map((c) => el("button.row", { onclick: () => navigate(`/comptes/${c.id}`) }, [
      el("span.dot", { style: `--c:${TYPES[c.type].couleur}` }),
      el("span.row__main", [el("b", [c.nom, !ecriture(c.id) ? el("span.badge.badge--lecture", "Lecture seule") : null]), el("small", `${c.banque} · départ ${fmtCents(c.solde_depart_cents)} le ${fmtDate(c.date_depart)}`)]),
      el("span.go", "›"),
    ])))],
  });
}

export async function compteFormScreen({ id }) {
  const nouveau = id === "nouveau";
  const c = nouveau
    ? { nom: "", type: "commun", banque: "SG", numero_fin: "", debit_differe: false, solde_depart_cents: 0, date_depart: new Date().toISOString().slice(0, 10), motifs_virement: [] }
    : await getCompte(id);
  const enEuros = (x) => (x == null ? "" : centsToInput(x).replace(/,00$/, ""));
  const f = { ...c, solde: centsToInput(c.solde_depart_cents), motifs: (c.motifs_virement || []).join("\n"),
    rouge: enEuros(c.seuil_rouge_cents), vert: enEuros(c.seuil_vert_cents) };
  const msg = el("div");

  const enregistrer = btn("Enregistrer", {
    onClick: async () => {
      msg.replaceChildren();
      const cents = parseCents(f.solde);
      if (cents == null) return msg.replaceChildren(erreur("Solde de départ illisible."));
      if (!f.nom.trim()) return msg.replaceChildren(erreur("Le nom est obligatoire."));
      const seuil = (txt) => (String(txt ?? "").trim() === "" ? null : parseCents(txt));
      const rouge = seuil(f.rouge), vert = seuil(f.vert);
      if (f.rouge.trim() && rouge == null) return msg.replaceChildren(erreur("Seuil rouge illisible."));
      if (f.vert.trim() && vert == null) return msg.replaceChildren(erreur("Seuil vert illisible."));
      if (rouge != null && vert != null && rouge > vert) return msg.replaceChildren(erreur("Le seuil rouge doit être inférieur ou égal au seuil vert."));
      enregistrer.disabled = true;
      try {
        await saveCompte({
          id: nouveau ? undefined : c.id, nom: f.nom.trim(), type: f.type, banque: f.banque.trim(),
          numero_fin: f.numero_fin?.trim() || null, debit_differe: f.debit_differe,
          solde_depart_cents: cents, date_depart: f.date_depart,
          motifs_virement: f.motifs.split("\n").map((s) => s.trim()).filter(Boolean),
          seuil_rouge_cents: rouge, seuil_vert_cents: vert,
        });
        toast("Compte enregistré");
        navigate("/comptes");
      } catch (e) {
        msg.replaceChildren(erreur(errMsg(e)));
        enregistrer.disabled = false;
      }
    },
  });

  const form = box([
    el("div.form-grid", [
      field("Nom", input(f.nom, (v) => (f.nom = v))),
      field("Type", select(f.type, Object.entries(TYPES).map(([k, t]) => [k, t.label]), (v) => (f.type = v))),
      field("Banque", input(f.banque, (v) => (f.banque = v))),
      field("4 derniers chiffres du n° de compte", input(f.numero_fin, (v) => (f.numero_fin = v.replace(/\D/g, "").slice(-4)), { inputmode: "numeric", placeholder: "ex. 3272" }),
        "Reconnaît le compte à l'import, et les virements vers lui. Le numéro complet n'est jamais enregistré."),
      field("Solde de départ (€)", input(f.solde, (v) => (f.solde = v), { inputmode: "decimal" }),
        "Solde affiché par la banque au soir de la date de départ."),
      field("Date de départ", input(f.date_depart, (v) => (f.date_depart = v), { type: "date" })),
    ]),
    el("div", [
      el("h3.seuils__t", "Couleur du solde prévisionnel de fin de mois"),
      el("div.form-grid", [
        field("Rouge en dessous de (€)", input(f.rouge, (v) => (f.rouge = v), { inputmode: "decimal", placeholder: "ex. 1000" })),
        field("Vert au-dessus de (€)", input(f.vert, (v) => (f.vert = v), { inputmode: "decimal", placeholder: "ex. 1500" })),
      ]),
      el("p.note", "Facultatif. Entre les deux, le solde est orange. Avec un seul seuil : rouge en dessous, ou vert au-dessus ; sinon il reste neutre."),
    ]),
    checkbox("Carte à débit différé (achats CB débités le mois suivant)", f.debit_differe, (v) => (f.debit_differe = v)),
    field("Reconnaître ce compte dans les virements", el("textarea.input", {
      rows: 3, value: f.motifs, placeholder: "Un texte par ligne, ex. SARL EXEMPLE", oninput: (e) => (f.motifs = e.target.value),
    }), "Un virement dont le libellé contient l'un de ces textes est un virement interne vers ou depuis ce compte."),
  ], "stack");

  const modifiable = nouveau || ecriture(c.id);
  if (!modifiable) form.querySelectorAll("input, select, textarea").forEach((x) => (x.disabled = true));
  const children = modifiable
    ? [form, msg, el("div.actions-bar", enregistrer)]
    : [el("div.banner.banner--warn", "Tu as accès à ce compte en lecture seule : tu peux le consulter, pas le modifier."), form];
  if (!nouveau) children.push(await membresBloc(c, modifiable));
  if (!nouveau && modifiable) children.push(await zoneSuppression(c));

  return screen(nouveau ? "Nouveau compte" : c.nom, { back: true, children });
}

const ROLES = [["ecriture", "Modification"], ["lecture", "Lecture seule"]];

async function membresBloc(c, modifiable) {
  const moi = (await session())?.user?.id;
  const liste = el("div.list");
  const msg = el("div");
  const tenter = async (fn, ok) => {
    msg.replaceChildren();
    try { await fn(); await charger(); if (ok) toast(ok); } catch (e) { msg.replaceChildren(erreur(errMsg(e))); }
  };
  const charger = async () => {
    const membres = await membresCompte(c.id);
    liste.replaceChildren(...membres.map((m) => {
      const role = m.role || "ecriture";
      const soi = m.user_id === moi;
      const choix = modifiable && !soi
        ? select(role, ROLES, (v) => tenter(() => changerRoleMembre(c.id, m.user_id, v), "Droit modifié"))
        : el("small", (ROLES.find(([k]) => k === role) || ROLES[0])[1]);
      return el("div.row", [
        el("span.row__main", [el("b", m.email), soi ? el("small", "toi") : null]),
        choix,
        modifiable && !soi ? el("button.link", { onclick: () => {
          if (confirm(`Retirer l'accès de ${m.email} au compte « ${c.nom} » ? Ses données restent, elle ne les verra plus.`)) tenter(() => retirerMembre(c.id, m.user_id), "Accès retiré");
        } }, "Retirer") : null,
      ]);
    }));
  };
  await charger();
  const f = { email: "", role: "lecture" };
  const champ = input("", (v) => (f.email = v), { type: "email", placeholder: "e-mail d'un utilisateur existant" });
  return box([
    el("h2", "Accès"),
    el("p.sub", "Personnes qui voient ce compte. « Lecture seule » : elles consultent sans rien pouvoir modifier."),
    liste,
    modifiable ? el("div.inline", [champ, select(f.role, ROLES, (v) => (f.role = v)), btn("Donner accès", {
      variant: "ghost",
      onClick: () => tenter(async () => { await ajouterMembre(c.id, f.email.trim(), f.role); champ.value = ""; f.email = ""; }, "Accès ajouté"),
    })]) : null,
    modifiable ? el("p.note", "La personne doit d'abord avoir un compte de connexion, créé dans Supabase (Authentication › Users › Add user).") : null,
    msg,
  ], "stack");
}

/** Supprimer le compte bancaire et tout ce qui s'y rattache, après confirmation forte. */
async function zoneSuppression(c) {
  const n = await nbOperations(c.id);
  const f = { nom: "" };
  const msg = el("div");
  const supprimer = btn("Supprimer définitivement", {
    variant: "danger",
    onClick: async () => {
      msg.replaceChildren();
      if (f.nom.trim() !== c.nom.trim()) return msg.replaceChildren(erreur(`Retape exactement le nom du compte : « ${c.nom} ».`));
      if (!confirm(`Dernière confirmation : supprimer « ${c.nom} » et ses ${n} opérations ? C'est irréversible.`)) return;
      supprimer.disabled = true;
      try { await deleteCompte(c.id); toast("Compte supprimé"); navigate("/comptes"); }
      catch (e) { msg.replaceChildren(erreur(errMsg(e))); supprimer.disabled = false; }
    },
  });
  return box([
    el("h2", "Supprimer ce compte"),
    el("p", `Efface le compte « ${c.nom} » pour tout le monde, avec ses ${n} opération(s), ses récurrences, ses imports, ses rapprochements et les accès. C'est irréversible.`),
    el("div.actions-bar", btn("1. Exporter une sauvegarde d'abord", { variant: "ghost", onClick: async () => {
      try { await exporterJSON(); toast("Sauvegarde téléchargée"); } catch (e) { msg.replaceChildren(erreur(errMsg(e))); }
    } })),
    field(`2. Retape le nom du compte pour confirmer`, input("", (v) => (f.nom = v), { placeholder: c.nom })),
    msg,
    el("div.actions-bar", supprimer),
  ], "stack zone-danger");
}
