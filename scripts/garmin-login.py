#!/usr/bin/env python3
"""Connexion Garmin personnelle, à lancer sur TON ordinateur.

Produit le jeton à coller dans ChatYourTraining > Intégrations > Garmin.
Ton mot de passe est envoyé uniquement à Garmin : il n'est ni affiché, ni
enregistré, ni transmis à l'application.

Installation (une fois) :
    python3 -m venv .venv-garmin
    .venv-garmin/bin/pip install "garminconnect==0.3.22"

Utilisation :
    .venv-garmin/bin/python scripts/garmin-login.py

Python 3.12 ou plus récent est nécessaire.
"""

import json
import os
import subprocess
import sys
from getpass import getpass


def copy_to_clipboard(text: str) -> bool:
    """Copie le jeton (macOS) pour éviter de l'afficher dans le terminal."""
    try:
        subprocess.run(["pbcopy"], input=text.encode(), check=True)
        return True
    except (OSError, subprocess.CalledProcessError):
        return False


def main() -> int:
    if sys.version_info < (3, 12):
        print("Python 3.12 ou plus récent est nécessaire.", file=sys.stderr)
        return 1
    try:
        from garminconnect import (
            Garmin,
            GarminConnectAuthenticationError,
            GarminConnectConnectionError,
            GarminConnectTooManyRequestsError,
        )
    except ImportError:
        print(
            "Bibliothèque manquante. Lance d'abord :\n"
            "  python3 -m venv .venv-garmin\n"
            '  .venv-garmin/bin/pip install "garminconnect==0.3.22"',
            file=sys.stderr,
        )
        return 1

    email = input("E-mail Garmin : ").strip()
    password = getpass("Mot de passe Garmin (invisible) : ")
    print("Connexion en cours, cela peut prendre une minute…")

    api = Garmin(
        email=email,
        password=password,
        prompt_mfa=lambda: input("Code de vérification Garmin : ").strip(),
    )
    os.environ.pop("GARMINTOKENS", None)
    try:
        # Aucun dossier de jetons : rien n'est écrit sur le disque.
        api.login()
    except GarminConnectTooManyRequestsError:
        print(
            "Garmin bloque temporairement les connexions. Attends au moins une "
            "heure avant de réessayer : insister prolonge le blocage.",
            file=sys.stderr,
        )
        return 2
    except GarminConnectAuthenticationError:
        print("Identifiants ou code refusés par Garmin.", file=sys.stderr)
        return 3
    except GarminConnectConnectionError:
        print("Garmin est injoignable ou a refusé la connexion.", file=sys.stderr)
        return 4

    tokens = json.loads(api.client.dumps())
    if not tokens.get("di_token") or not tokens.get("di_refresh_token"):
        print(
            "Garmin a accepté la connexion sans fournir de jeton durable. "
            "Réessaie dans une heure.",
            file=sys.stderr,
        )
        return 5

    text = json.dumps(tokens)
    print("\nConnexion réussie.")
    if "--print" not in sys.argv and copy_to_clipboard(text):
        print("Le jeton est dans ton presse-papiers : colle-le dans Intégrations > Garmin.")
        print("(Ajoute --print pour l'afficher à la place.)")
    else:
        print("Copie toute la ligne suivante dans Intégrations > Garmin :\n")
        print(text)
    print("\nCe jeton donne accès à ton compte Garmin : ne le partage pas.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
