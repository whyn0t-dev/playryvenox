# Lancer Ryvenox Empire sur CrazyGames (et garder playryvenox.com)

Un seul code, deux versions :

| | playryvenox.com | CrazyGames |
|---|---|---|
| Build | `yarn build` | `yarn build:crazygames` → `frontend/crazygames-build.zip` |
| Connexion | Email (Supabase) **ou invité** | Automatique : compte CrazyGames, sinon invité |
| Pubs | AdSense / GameMonetize | SDK CrazyGames uniquement (vidéo récompensée, midgame) |
| Pages | Site complet (accueil, FAQ, légal…) | Jeu plein écran avec onglets (améliorations, succès, prestige, classement, base, profil) |
| Backend / base | **le même** (Render + Supabase) : un seul classement mondial | idem |

La plateforme est choisie au build (`REACT_APP_PLATFORM=crazygames`) ou par l'URL
(`?platform=crazygames`, pour une version iframe hébergée sur ton domaine).

---

## 1. Backend (Render) — à faire en premier

1. Déploie la branche `crazygames-launch` sur ton service Render.
   Au démarrage, le serveur applique tout seul la migration (`backend/migrations.py`) :
   uniquement des **ajouts** (colonnes, table des succès, index). Aucune donnée supprimée.
   Le SQL équivalent est dans `backend/migrations/001_crazygames_launch.sql` si tu préfères
   le lancer à la main dans l'éditeur SQL de Supabase avant.
   👉 Fais quand même une sauvegarde Supabase (Database → Backups) avant.
2. Variables d'environnement Render à ajouter :

   | Variable | Valeur |
   |---|---|
   | `CRAZYGAMES_GAME_ID` | l'ID de ton jeu sur developer.crazygames.com (fortement recommandé : refuse les jetons d'autres jeux) |
   | `TRUSTED_PROXY_HOPS` | `1` (Render) |
   | `CORS_ORIGIN_REGEX` | facultatif — par défaut les domaines CrazyGames sont autorisés |

   `JWT_SECRET_KEY` existe déjà : il signe maintenant aussi les sessions CrazyGames/invités.
   Ne le change pas sans raison (ça déconnecterait ces joueurs, sans perte de progression).
3. Vérifie : `https://playryvenox.onrender.com/api/health` → `{"status":"healthy"}`.

> ⚠️ Plan gratuit Render : le serveur s'endort après 15 min sans visite et met ~1 min
> à se réveiller. Sur un portail, les joueurs partiraient avant. Prends au minimum le
> plan payant le moins cher (instance toujours active) pour le lancement.

## 2. Site playryvenox.com

Rien ne change dans ton déploiement habituel (`yarn build`). Nouveautés visibles :
bouton **« Jouer en invité »** sur la page de connexion (la progression est transférée
si l'invité crée un compte ensuite), nouvel écran de jeu, prestige, succès.

## 3. Version CrazyGames

```bash
cd frontend
yarn install            # ou npm install
yarn build:crazygames   # crée crazygames-build.zip
```

1. developer.crazygames.com → **Submit game** → type **HTML5** → envoie `crazygames-build.zip`.
2. Teste dans le **QA Tool** : connexion invité, connexion CrazyGames en cours de partie
   (la progression invité doit être conservée), pub récompensée (boost + bonus ×2),
   pub refusée/échouée → **aucune** récompense, son coupé pendant les pubs, mobile portrait.
3. Remplis la fiche : titre, description, captures 16:9, miniatures, catégorie (Clicker / Idle).

## 4. Fichiers manquants dans le dépôt

`public/sounds/music.mp3`, `public/logo-ryvenox.png` et `public/og-cover-ryvenox.png`
sont référencés mais absents du dépôt : ajoute-les dans `frontend/public/`
(sinon pas de musique ni d'icône, sur le site comme sur CrazyGames).

## 5. Tests

```bash
# Base Postgres JETABLE uniquement (le schéma est effacé !)
psql "$TEST_DATABASE_URL" -f backend/tests/old_schema.sql
TEST_DATABASE_URL=postgresql://... python backend/tests/run_integration_tests.py
```
