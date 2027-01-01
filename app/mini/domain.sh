#!/usr/bin/env bash
# Run in Google Cloud Shell: bash domain.sh <project> <your.domain>. Asks for the domain and prints the DNS records to add. NOT YET RUN against a real project.
set -euo pipefail
project="$(gcloud projects describe "${1:?project}" --format='value(projectId)')"
domain="${2:?domain}"
[[ "$domain" =~ ^([a-z0-9-]+\.)+[a-z]{2,}$ ]] || { echo "Not a domain: $domain"; exit 1; }
api="https://firebasehosting.googleapis.com/v1beta1/projects/$project/sites/$project/customDomains"
auth=(-H "Authorization: Bearer $(gcloud auth print-access-token)" -H "x-goog-user-project: $project")
curl -sS "${auth[@]}" -H 'Content-Type: application/json' -X POST "$api?customDomainId=$domain" -d '{}' >/dev/null
sleep 20
echo "Add these records where you manage $domain:"
curl -sS "${auth[@]}" "$api/$domain" | python3 -c '
import json,sys
d=json.load(sys.stdin)
if "error" in d: sys.exit(d["error"].get("message","Google refused."))
rows=[r for u in d.get("requiredDnsUpdates",{}).get("desired",[]) for r in u.get("records",[])]
for r in rows: print("  %-6s %-40s %s" % (r.get("type"), r.get("domainName"), r.get("rdata")))
if not rows: print("  (not ready: run this again in a minute)")'
