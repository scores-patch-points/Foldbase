#!/usr/bin/env bash
# Run in Google Cloud Shell: bash deploy.sh <project id or number>. Makes the person's mini site, or updates it. NOT YET RUN against a real project.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
want="${1:?usage: bash deploy.sh <project id or number>}"
project="$(gcloud projects describe "$want" --format='value(projectId)' 2>/dev/null || true)"
if [ -z "$project" ]; then gcloud projects create "$want" --name=forms; project="$want"; fi
gcloud services enable firebase.googleapis.com firebasehosting.googleapis.com firestore.googleapis.com forms.googleapis.com drive.googleapis.com --project="$project"
if ! firebase projects:list 2>/dev/null | grep -qw "$project"; then
  firebase projects:addfirebase "$project" || { echo "Open https://console.firebase.google.com , accept Firebase's terms if you agree, then run this again."; exit 1; }
fi
gcloud firestore databases describe --project="$project" >/dev/null 2>&1 || gcloud firestore databases create --project="$project" --location="${LOCATION:-nam5}"
out="$(mktemp -d)"
node "$here/build.mjs" "$out" "$project"
(cd "$out" && firebase deploy --only hosting,firestore:rules --project "$project")
echo
echo "Your site: ${project}.web.app"
echo "Type that into Foldbase, under Your site."
