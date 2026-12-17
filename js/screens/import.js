// Import d'un relevé (OFX, CSV de compte ou de carte) : ne présente que les nouvelles lignes et les doutes

import { el, fmtCents, fmtDate, errMsg, toast } from "../util.js";
import { screen, btn, box, erreur } from "../ui.js";
import { listComptesModifiables as listComptes, listCategories, listRegles, TYPES } from "../db.js";
import { currentQuery, navigate } from "../router.js";
import { parseOFX, preparer } from "../ofx.js";
import { parseCSV } from "../csv.js";
import { classer, valider, nonVues, daterAchats } from "../importer.js";

const jj = (iso) => fmtDate(iso, { day: "2-digit", month: "2-digit" });

/** Les exports SG sont en Windows-1252, sauf le CSV d'un compte, en UTF-8. */
function decoder(octets) {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(octets); }
  catch { return new TextDecoder("windows-1252").decode(octets); }
}

export async function importScreen() {
  const [comptes, categories, regles] = await Promise.all([listComptes(), listCategories(), listRegles()]);
  if (!comptes.length) return screen("Importer un relevé", { children: [erreur("Tu n'as aucun compte que tu peux modifier : l'import n'est pas possible en lecture seule.")] });
  const interne = categories.find((c) => c.nom === "Mouvement interne");
  const catById = Object.fromEntries(categories.map((c) => [c.id, c]));

  let etat = null; // { releve, nom, compte, rows, fait }
  const zone = el("div");

  /* ---------- Lecture du fichier ---------- */
  const lire = (file) => {
    const fr = new FileReader();
    fr.onload = async () => {
      try {
        const txt = decoder(fr.result);
        const releve = /<STMTTRN>|OFXHEADER/.test(txt) ? parseOFX(txt) : parseCSV(txt);
        if (!releve.lignes.length) return toast("Aucune opération trouvée dans ce fichier");
        const fin4 = releve.numeroCompte.slice(-4);
        const compte = comptes.find((c) => c.numero_fin && fin4 && c.numero_fin.endsWith(fin4))
          || comptes.find((c) => c.id === currentQuery().get("compte")) || comptes[0];
        if (releve.carte) {
          // Le fichier n'indique que la carte : on prend le compte à débit différé
          const differes = comptes.filter((c) => c.debit_differe);
          etat = { releve, nom: file.name, reconnu: differes.length === 1 };
          await analyser(differes[0] || compte);
          return;
        }
        etat = { releve, nom: file.name, reconnu: Boolean(compte.numero_fin && compte.numero_fin.endsWith(fin4)) };
        await analyser(compte);
      } catch (e) {
        zone.replaceChildren(erreur("Lecture impossible : " + errMsg(e)));
      }
    };
    fr.readAsArrayBuffer(file);
  };

  const analyser = async (compte) => {
    zone.replaceChildren(el("p.note", "Analyse du relevé…"));
    etat.compte = compte;
    etat.fait = null;
    let lignes = await preparer(etat.releve, { regles, autresComptes: comptes.filter((c) => c.id !== compte.id), interneId: interne?.id });
    if (etat.releve.carte) lignes = daterAchats(lignes, compte);
    etat.rows = await classer(lignes, compte);
    const client = categories.find((c) => c.nom === "Encaissement client");
    for (const r of etat.rows) if (r.recette && client) {
      r.prendre = r.l.mode === "Virement" || r.l.categorie_id === client.id; // à décocher si ce n'est pas un client
      Object.assign(r, { categorie_id: client.id, pro: client.pro_defaut });
    }
    dessiner();
  };

  const fichier = el("input", { type: "file", accept: ".ofx,.qfx,.csv", hidden: true, onchange: (e) => e.target.files[0] && lire(e.target.files[0]) });
  const depot = el("div.box.drop", {
    ondragover: (e) => { e.preventDefault(); depot.classList.add("over"); },
    ondragleave: () => depot.classList.remove("over"),
    ondrop: (e) => { e.preventDefault(); depot.classList.remove("over"); if (e.dataTransfer.files[0]) lire(e.dataTransfer.files[0]); },
  }, [
    el("div.drop__ico", "📥"),
    el("div", [el("b", "Dépose ton relevé .ofx ou .csv ici"), " ou ", el("button.link", { onclick: () => fichier.click() }, "choisis-le"), fichier]),
    el("div.lbl", "Le fichier est lu sur cet appareil et n'est jamais envoyé ; ton RIB et les numéros de compte ne sont pas enregistrés."),
  ]);

  /* ---------- Affichage ---------- */
  const optCategories = (r) => {
    const sel = el("select.input.input--sm", { onchange: (e) => {
      r.categorie_id = e.target.value || null;
      r.pro = Boolean(catById[r.categorie_id]?.pro_defaut);
      dessiner();
    } }, [el("option", { value: "" }, "— Sans catégorie —")]);
    const groupes = {};
    for (const c of categories) {
      (groupes[c.groupe] ||= el("optgroup", { label: c.groupe }))
        .append(el("option", { value: c.id, selected: c.id === r.categorie_id }, `${c.icone} ${c.nom}`));
    }
    sel.append(...Object.values(groupes));
    return sel;
  };

  const dateCell = (l) => el("div.imp__d", [jj(l.date_achat || l.date), !l.carte && l.date_achat && l.date_achat !== l.date ? el("small", `débit ${jj(l.date)}`) : null]);
  const montant = (c) => el("div.amt", { class: c > 0 ? "pos" : null }, (c > 0 ? "+" : "") + fmtCents(c));
  const opTxt = (c) => `« ${c.o.libelle} » du ${jj(c.o.date_achat || c.o.date)} (${fmtCents(c.o.montant_cents)})${c.o.statut === "prevu" ? " · prévu" : ""}`;

  const ligne = (r) => {
    const l = r.l;
    if (r.nommer) {
      return el("div.imp", [dateCell(l), el("div.imp__c", [
        el("input.input.input--sm.imp__lib", { value: r.nommer.libelle, oninput: (e) => (r.nommer.libelle = e.target.value) }),
        el("div.imp__raw", l.libelle_banque),
        el("div.lbl", `déjà importé sous « ${r.nommer.o.libelle} »`),
      ]), montant(l.montant_cents)]);
    }
    if (r.kind === "new") {
      return el("div.imp", [dateCell(l), el("div.imp__c", [
        el("input.input.input--sm.imp__lib", { value: r.libelle, oninput: (e) => (r.libelle = e.target.value) }),
        el("div.imp__raw", l.libelle_banque),
        el("div.imp__prop", [
          optCategories(r),
          l.suggeree ? el("span.pill.p-pointe", "suggérée") : el("span.pill.p-int", "à choisir"),
          el("label.check", [el("input", { type: "checkbox", checked: r.pro, onchange: (e) => (r.pro = e.target.checked) }), "Pro"]),
          l.compteInterne ? el("span.pill.p-int", `↔ ${l.compteInterne.nom}`) : null,
          !l.suggeree ? el("label.check", [el("input", { type: "checkbox", checked: r.regle, onchange: (e) => (r.regle = e.target.checked) }), "Retenir pour la suite"]) : null,
        ]),
      ]), montant(l.montant_cents)]);
    }
    if (r.kind === "doute") {
      return el("div.imp", [dateCell(l), el("div.imp__c", [
        el("b", l.libelle), el("div.imp__raw", l.libelle_banque),
        el("div.imp__prop", el("span.pill.p-int", r.pourquoi)),
        el("div.chips", [
          ...r.cands.map((c, k) => el("button.chip", { class: r.res === k ? "on" : null, onclick: () => { r.res = k; dessiner(); } }, `= ${opTxt(c)}`)),
          el("button.chip", { class: r.res === "new" ? "on" : null, onclick: () => { r.res = "new"; dessiner(); } }, "Nouvelle opération"),
        ]),
      ]), montant(l.montant_cents)]);
    }
    if (r.kind === "carte") {
      return el("div.imp", [dateCell(l), el("div.imp__c", [el("b", l.libelle), el("div.imp__prop", [el("span.pill.p-pointe", "↔"), `${r.ops.length} achats de la carte, pour le même total`])]), montant(l.montant_cents)]);
    }
    if (r.kind === "match") {
      return el("div.imp", [dateCell(l), el("div.imp__c", [el("b", l.libelle), el("div.imp__prop", [el("span.pill.p-pointe", "↔"), opTxt(r.cand)])]), montant(l.montant_cents)]);
    }
    if (r.recette) {
      return el("div.imp", [dateCell(l), el("div.imp__c", [
        el("input.input.input--sm.imp__lib", { value: r.libelle, oninput: (e) => (r.libelle = e.target.value) }),
        el("div.imp__raw", l.libelle_banque),
        el("label.check", [el("input", { type: "checkbox", checked: r.prendre, onchange: (e) => { r.prendre = e.target.checked; dessiner(); } }), "C'est un client : à provisionner"]),
      ]), montant(l.montant_cents)]);
    }
    return el("div.imp.imp--off", [dateCell(l), el("div.imp__c", l.libelle), montant(l.montant_cents)]);
  };

  const section = (rows, titre, aide, replie = false) => {
    if (!rows.length) return null;
    const head = el("div.sechead", [el("h2", [titre, el("span.lbl", ` (${rows.length})`)]), el("span.lbl", aide)]);
    return replie
      ? [head, el("details.list", [el("summary.imp__sum", "Afficher le détail"), ...rows.map(ligne)])]
      : [head, el("div.list", rows.map(ligne))];
  };

  async function rapprochementBloc(compte, rappro) {
    if (etat.releve.carte) return el("p.note", "Pas de rapprochement pour une carte : ces achats ne sont pas encore sortis du compte.");
    if (!rappro) return el("p.note", "Le relevé ne contient pas de solde : pas de rapprochement automatique.");
    const okR = rappro.ecart === 0;
    const formule = el("div.formula", [
      box([el("div.lbl", "Solde Compta-Budget"), el("div.hero.num", fmtCents(rappro.outil))]), el("span.sign", "−"),
      box([el("div.lbl", "Solde banque (relevé)"), el("div.hero.num", fmtCents(rappro.banque))]), el("span.sign", "="),
      box([el("div.lbl", "Écart"), el("div.hero.num", { style: `color:var(${okR ? "--pos" : "--warn"})` }, fmtCents(rappro.ecart))], okR ? "em" : ""),
    ]);
    if (okR) return el("div", [el("div.sechead", el("h2", `Rapprochement au ${fmtDate(rappro.date)}`)), formule,
      el("div.banner.banner--ok", `✓ ${compte.nom} rapproché au ${fmtDate(rappro.date)}`)]);
    const nv = await nonVues(compte, etat.releve.debut, rappro.date);
    const somme = nv.reduce((s, o) => s + o.montant_cents, 0);
    const reste = rappro.ecart - somme;
    return el("div", [
      el("div.sechead", el("h2", `Rapprochement au ${fmtDate(rappro.date)}`)), formule,
      box([
        el("div.row2", [el("b", "Opérations saisies pas encore vues par la banque"), el("b.num", fmtCents(somme))]),
        el("p.note", compte.debit_differe ? "Sur ce compte à débit différé, ce sont souvent les achats CB du mois, débités le mois suivant." : "Opérations saisies à la main ou reprises, absentes du relevé."),
        nv.length ? el("div.list", nv.map((o) => el("div.row", [el("span.row__main", [el("b", o.libelle), el("small", fmtDate(o.date))]), el("span.amt", fmtCents(o.montant_cents))]))) : null,
        el("div.row2", { style: "margin-top:12px" }, [el("b", "Reste à expliquer"), el("b.num", { style: `color:var(${reste === 0 ? "--pos" : "--warn"})` }, fmtCents(reste))]),
        reste !== 0 ? el("p.note", "Opération manquante, montant erroné, ou solde de départ du compte à corriger (Paramètres › Comptes).") : null,
      ], "stack"),
    ]);
  }

  function dessiner() {
    if (!etat) return zone.replaceChildren();
    const { releve, nom, compte, rows, fait } = etat;
    const de = (k) => rows.filter((r) => r.kind === k || (k === "match" && r.kind === "carte"));
    const carte = releve.carte, refus = carte && !compte.debit_differe;
    const doutesOuverts = de("doute").filter((r) => r.res == null).length;
    const aNommer = rows.filter((r) => r.nommer);
    const aValider = de("new").length + de("match").length + de("doute").length - doutesOuverts + de("avant").filter((r) => r.prendre).length + aNommer.length;

    const entete = el("div.toolbar", { style: "margin:16px 0 6px" }, [
      el("span", ["📄 ", el("b", nom)]),
      el("span.lbl", `${releve.lignes.length} lignes · du ${fmtDate(releve.debut)} au ${fmtDate(releve.fin)} · compte`),
      fait ? el("b", compte.nom) : el("select.input.input--sm", { style: "width:auto", onchange: (e) => analyser(comptes.find((c) => c.id === e.target.value)) },
        comptes.map((c) => el("option", { value: c.id, selected: c.id === compte.id }, c.nom))),
      !etat.reconnu && !fait ? el("span.pill.p-int", "compte à confirmer") : null,
    ]);
    const compteurs = el("div.chips", [
      el("span.pill.p-int", `${de("doute").length} à vérifier`), el("span.pill.p-passe", `${de("new").length} nouvelles`),
      el("span.pill.p-pointe", `${de("match").length} associées`), el("span.pill.p-prevu", `${de("dup").length} déjà importées`),
      de("avant").length ? el("span.pill.p-prevu", `${de("avant").length} avant le départ du compte (${fmtDate(compte.date_depart)})`) : null,
    ]);

    if (fait) {
      zone.replaceChildren(...[entete, el("div.banner.banner--ok", `✓ ${fait.n} ${carte ? "achats de carte enregistrés, en attente de débit" : "opérations importées ou complétées"}${doutesOuverts ? ` · ${doutesOuverts} doute(s) laissé(s) pour le prochain import` : ""}`), fait.bloc,
        el("div.actions-bar", [btn("Voir le mois", { variant: "ghost", onClick: () => navigate(`/mois?compte=${compte.id}&m=${(carte ? rows.map((r) => r.l.date).sort().at(-1) : releve.fin).slice(0, 7)}`) })])].filter(Boolean));
      return;
    }
    const valBtn = btn(`Valider l'import (${aValider})`, {
      disabled: !aValider || refus,
      onClick: async () => {
        valBtn.disabled = true;
        try {
          const res = await valider(rows, compte, releve, nom);
          etat.fait = { n: res.n, bloc: await rapprochementBloc(compte, res.rappro) };
          dessiner();
          window.scrollTo(0, 0);
        } catch (e) {
          toast("Erreur : " + errMsg(e));
          valBtn.disabled = false;
        }
      },
    });
    zone.replaceChildren(...[
      entete, compteurs,
      carte && !refus ? el("p.note", "Achats par carte pas encore débités : ils sont déduits du solde prévisionnel à la date d'achat, puis seront pointés par le relevé du compte.") : null,
      rows.aVerifier && !fait ? erreur(`Le débit de carte « ${rows.aVerifier.libelle} » du ${fmtDate(rows.aVerifier.date)} (${fmtCents(rows.aVerifier.montant_cents)}) est déjà importé en une seule ligne. Si des achats ci-dessous en font partie, ils seraient comptés deux fois : vérifie avant de valider.`) : null,
      refus ? erreur(`« ${compte.nom} » n'est pas à débit différé. Choisis le bon compte ci-dessus, ou coche « Carte à débit différé » dans sa fiche (Paramètres › Comptes), puis redépose le fichier.`) : null,
      section(de("doute"), "À vérifier", "un clic pour trancher"),
      section(de("new"), "Nouvelles opérations", "catégorie suggérée par tes règles"),
      section(de("avant").filter((r) => r.recette), "Encaissements d'avant le départ", "pour compléter la provision URSSAF du trimestre ; le solde ne change pas"),
      section(de("match"), "Associées automatiquement", "opérations prévues ou saisies retrouvées", true),
      section(aNommer, "Noms retrouvés", "virements déjà importés : seul le libellé est complété"),
      section(de("dup").filter((r) => !r.nommer), "Déjà importées", "ignorées", true),
      !aValider && !doutesOuverts ? el("div.banner.banner--ok", "Rien de nouveau dans ce relevé.") : null,
      el("div.valbar", [el("span.lbl", doutesOuverts ? `${doutesOuverts} doute(s) non tranché(s) : laissés pour le prochain import` : "Tout est prêt"), valBtn]),
    ].flat().filter(Boolean));
  }

  return screen("Importer un relevé", {
    sub: "Export OFX ou CSV d'un compte SG ou SG Pro, ou CSV d'une carte à débit différé",
    children: [depot, zone],
  });
}
