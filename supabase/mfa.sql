-- Compta-Budget — la base exige le code de double authentification
--
-- À exécuter une fois dans Supabase (SQL Editor → New query → coller → Run), APRÈS avoir
-- activé la double authentification dans l'appli (Paramètres) et vérifié qu'elle marche.
-- Le script est rejouable.
--
-- Effet : pour un utilisateur qui a activé la double authentification (facteur TOTP
-- vérifié), la base refuse toute lecture et toute écriture tant que sa session n'a pas
-- été validée par le code (niveau « aal2 »). Un mot de passe volé ne suffit donc plus,
-- même en appelant la base sans passer par l'appli.
-- Un utilisateur qui ne l'a pas activée n'est pas concerné : il garde l'accès avec son
-- mot de passe, jusqu'à ce qu'il l'active à son tour.

-- Vrai si la session a été validée par le code, ou si l'utilisateur n'a pas de facteur vérifié.
-- security definer : auth.mfa_factors n'est pas lisible par les utilisateurs connectés.
create or replace function mfa_ok() returns boolean
language sql stable security definer set search_path = public, auth as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
      or not exists (
        select 1 from auth.mfa_factors f
        where f.user_id = auth.uid() and f.status = 'verified'
      );
$$;

revoke execute on function mfa_ok() from anon, public;
grant execute on function mfa_ok() to authenticated;

-- Politique « restrictive » : elle s'ajoute aux politiques existantes (il faut les deux).
do $$
declare t text;
begin
  foreach t in array array['comptes', 'compte_membres', 'categories', 'regles', 'recurrences',
                           'operations', 'rapprochements', 'imports', 'urssaf_taux'] loop
    execute format('drop policy if exists %1$s_mfa on %1$s', t);
    execute format('create policy %1$s_mfa on %1$s as restrictive for all to authenticated
      using (mfa_ok()) with check (mfa_ok())', t);
  end loop;
end $$;

-- Les fonctions security definer échappent aux politiques : même exigence pour elles
-- (ajouter_membre et membres_compte passent par est_membre).
create or replace function est_membre(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select mfa_ok() and exists (select 1 from compte_membres where compte_id = c and user_id = auth.uid());
$$;

-- ---------- Pour revenir en arrière ----------
-- do $$ declare t text; begin
--   foreach t in array array['comptes', 'compte_membres', 'categories', 'regles', 'recurrences',
--                            'operations', 'rapprochements', 'imports', 'urssaf_taux'] loop
--     execute format('drop policy if exists %1$s_mfa on %1$s', t);
--   end loop;
-- end $$;
-- create or replace function est_membre(c uuid) returns boolean
-- language sql stable security definer set search_path = public as $$
--   select exists (select 1 from compte_membres where compte_id = c and user_id = auth.uid());
-- $$;
