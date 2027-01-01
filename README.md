# Mes œufs

Application web locale et mobile pour noter la ponte quotidienne de chaque poule du jardin, puis consulter des statistiques annuelles globales et individuelles.

## Fonctionnalités

- trois poules initiales : **Wasabi**, **Ginger** et **Daysi** ;
- ajout et renommage des poules, avec des identifiants stables qui conservent tout l’historique ;
- archivage et réactivation : une poule archivée disparaît des nouveaux relevés, mais pas de ses anciennes statistiques ;
- saisie d’un compteur par poule et par date, avec de gros boutons +/− adaptés au téléphone ;
- catégorie **Non attribué** pour les œufs dont la pondeuse est inconnue ;
- total quotidien calculé automatiquement et valeur `0` acceptée pour distinguer une journée sans œuf d’une journée non saisie ;
- modification et suppression des relevés existants, avec le détail de la répartition dans l’historique ;
- statistiques annuelles globales et par poule : total, jours de ponte, moyenne par jour de ponte et record ;
- totaux mensuels et sélecteur d’année ;
- export CSV avec une colonne par poule, le total et les œufs non attribués.

Aucune dépendance, aucun compte et aucun service cloud ne sont nécessaires. Node.js 20 ou plus récent suffit.

## Démarrer

Dans ce dossier :

```bash
node server.js
```

Le serveur écoute par défaut sur le port `3000`, sur toutes les interfaces réseau. La console affiche notamment une adresse de cette forme :

```text
Réseau : http://192.168.1.20:3000
```

Sur le téléphone :

1. le connecter au **même réseau Wi-Fi** que l’ordinateur ;
2. ouvrir l’adresse « Réseau » affichée dans la console ;
3. si nécessaire, autoriser le port TCP `3000` dans le pare-feu de l’ordinateur.

L’adresse `localhost` sur le téléphone désignerait le téléphone lui-même : il faut bien utiliser l’adresse IP de l’ordinateur. Celle-ci peut aussi être trouvée avec `hostname -I` sous Linux. L’adresse IP peut changer : utiliser celle affichée au dernier démarrage.

Pour utiliser un autre port :

```bash
PORT=8080 node server.js
```

## Données, migration et sauvegardes

Les données sont conservées dans `data/entries.json`, au format JSON version 2 :

- `hens` contient les identifiants, noms et statuts d’archivage des poules ;
- `entries` contient les compteurs par identifiant de poule et les œufs non attribués pour chaque date.

Les écritures sont sérialisées et le fichier est remplacé atomiquement. Au premier démarrage, le fichier est créé avec Wasabi, Ginger et Daysi.

Un ancien fichier version 1 est migré automatiquement : chaque ancien total devient des œufs **Non attribués**, et le fichier original est copié dans `data/entries.json.v1-backup`.

Pour sauvegarder les données, copier `data/entries.json` lorsque le serveur est arrêté, ou utiliser régulièrement le bouton **Exporter CSV** dans l’application.

Emplacement personnalisable :

```bash
DATA_FILE=/chemin/vers/mes-oeufs.json node server.js
```

## Tests

```bash
node --test
```

Les tests couvrent les calculs globaux et individuels, la validation, la persistance, les écritures concurrentes, la gestion des poules, la migration version 1, le CSV et le cycle complet de l’API.

## Sécurité

Cette version est prévue pour un **réseau local de confiance** : elle ne demande ni identifiant ni mot de passe. Toute personne capable d’atteindre le port du serveur sur le réseau peut consulter et modifier les relevés et les noms des poules. Ne pas exposer directement ce port sur Internet. Pour un usage sur un réseau partagé ou non fiable, ajouter au préalable une authentification et du HTTPS via un reverse proxy.
