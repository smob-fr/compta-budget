// Compta-Budget — client Supabase et authentification

import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

export const configure = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

// Arrivée par le lien « mot de passe oublié » de l'e-mail : lu avant que le client Supabase
// n'efface l'adresse. erreurLien : lien expiré ou déjà utilisé.
const retour = new URLSearchParams(location.hash.slice(1));
export const recuperation = retour.get("type") === "recovery";
export const erreurLien = retour.get("error_description");

export const supa = configure
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } })
  : null;

export async function session() {
  if (!supa) return null;
  const { data } = await supa.auth.getSession();
  return data.session;
}

export async function connexion(email, motDePasse) {
  const { error } = await supa.auth.signInWithPassword({ email, password: motDePasse });
  if (error) throw error;
}

/* ---------- Double authentification (TOTP) ----------
   Facultative par utilisateur. Une fois activée, la connexion demande en plus le code à
   6 chiffres de l'appli d'authentification (niveau « aal2 »). */

/**
 * { currentLevel, nextLevel } : nextLevel « aal2 » et currentLevel « aal1 » = code attendu.
 * La session enregistrée sur l'appareil peut dater d'avant l'activation du code : on la
 * rafraîchit d'abord pour connaître les facteurs actuels de l'utilisateur.
 */
export async function niveauAuth() {
  try { await supa.auth.refreshSession(); } catch { /* hors ligne : on garde la session enregistrée */ }
  return ok(await supa.auth.mfa.getAuthenticatorAssuranceLevel());
}

/** Vrai si la base attend le code de double authentification pour cette session. */
export async function codeAttendu() {
  const n = await niveauAuth();
  return n.nextLevel === "aal2" && n.currentLevel !== "aal2";
}

/** Facteurs TOTP : { verifies, enCours } (enCours = enrôlements jamais confirmés). */
export async function facteurs() {
  const { all = [] } = ok(await supa.auth.mfa.listFactors());
  const totp = all.filter((f) => f.factor_type === "totp");
  return { verifies: totp.filter((f) => f.status === "verified"), enCours: totp.filter((f) => f.status !== "verified") };
}

/** Commence l'activation : { id, qr, secret } (qr : image à scanner). */
export async function commencerTOTP() {
  for (const f of (await facteurs()).enCours) ok(await supa.auth.mfa.unenroll({ factorId: f.id }));
  const r = ok(await supa.auth.mfa.enroll({ factorType: "totp", friendlyName: "Compta-Budget" }));
  return { id: r.id, qr: r.totp.qr_code, secret: r.totp.secret };
}

/** Vérifie un code : confirme l'activation, ou passe la session au niveau « aal2 ». */
export async function verifierCode(factorId, code) {
  ok(await supa.auth.mfa.challengeAndVerify({ factorId, code: code.replace(/\s/g, "") }));
}

export async function desactiverTOTP(factorId) {
  ok(await supa.auth.mfa.unenroll({ factorId }));
}

/** Envoie l'e-mail de réinitialisation ; le lien ramène à l'adresse actuelle de l'appli. */
export async function motDePasseOublie(email) {
  ok(await supa.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname }));
}

export async function changerMotDePasse(motDePasse) {
  ok(await supa.auth.updateUser({ password: motDePasse }));
}

/** Déconnecte cet appareil, même si le serveur ne répond pas, puis recharge l'appli. */
export async function deconnexion() {
  try { await supa.auth.signOut({ scope: "local" }); } catch { /* la session locale est effacée quand même */ }
  location.replace(location.pathname);
}

/** Lève l'erreur Supabase éventuelle, sinon renvoie les données. */
export function ok({ data, error }) {
  if (error) throw error;
  return data;
}
