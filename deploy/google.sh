#!/usr/bin/env bash
# Sets AutoTrader up on Google Cloud, inside the free allowances. Run it in Cloud Shell:
#   bash deploy/google.sh check     can Google's servers read Yahoo prices? Stops the plan if not
#   bash deploy/google.sh setup     keys, server, app, nightly job, schedule, budget alert
#   bash deploy/google.sh copy      copy the data from Railway into the new, unused database
#   bash deploy/google.sh copy --replace   the last copy, on the day of the switch
#   bash deploy/google.sh restore FILE     load an encrypted backup instead, if Railway is already gone
#   bash deploy/google.sh update    put a new version of the code live
#   bash deploy/google.sh night     run the daily run now
#   bash deploy/google.sh schedule on|off
#   bash deploy/google.sh backup-key       show the two backup keys
# Keys are typed here, never in a chat. They are kept in one Secret Manager secret.
set -euo pipefail
cd "$(dirname "$0")/.."
REGION=us-east1; REPO=autotrader; API=autotrader-api; WEB=autotrader; JOB=autotrader-job; SECRET=autotrader-env
OLD_URL=https://backend-production-6d31c862.up.railway.app
say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

PROJECT=$(gcloud config get-value project 2>/dev/null || true)
[ -n "$PROJECT" ] && [ "$PROJECT" != "(unset)" ] || die "Choose the project first: gcloud config set project YOUR_PROJECT_ID"
NUMBER=$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')
BILLING=$(gcloud billing projects describe "$PROJECT" --format='value(billingAccountName)' 2>/dev/null | sed 's#billingAccounts/##' || true)
[ -n "$BILLING" ] || die "Project $PROJECT has no billing account linked. Link it under Billing, then run this again."
IMG=$REGION-docker.pkg.dev/$PROJECT/$REPO
RUNNER=autotrader-run@$PROJECT.iam.gserviceaccount.com
API_URL=https://$API-$NUMBER.$REGION.run.app; WEB_URL=https://$WEB-$NUMBER.$REGION.run.app

base() {
  say "Preparing project $PROJECT"
  gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com cloudscheduler.googleapis.com billingbudgets.googleapis.com --quiet
  # the guard comes before anything that could ever cost money. An alert sends email; it does not stop charges
  if ! gcloud billing budgets list --billing-account="$BILLING" --format='value(displayName)' 2>/dev/null | grep -qx autotrader-guard; then
    gcloud billing budgets create --billing-account="$BILLING" --display-name=autotrader-guard --budget-amount=1 --filter-projects="projects/$PROJECT" \
      --threshold-rule=percent=0.01 --threshold-rule=percent=0.5 --threshold-rule=percent=1.0 --quiet >/dev/null || die "The budget alert could not be created. Create it by hand under Billing > Budgets & alerts (amount 1), named autotrader-guard, then run this again."
  fi
  gcloud iam service-accounts describe "$RUNNER" >/dev/null 2>&1 || { gcloud iam service-accounts create autotrader-run --display-name="AutoTrader" --quiet; sleep 10; }
  # new projects build with this account, which starts without the right to
  gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$NUMBER-compute@developer.gserviceaccount.com" --role=roles/cloudbuild.builds.builder --condition=None --quiet >/dev/null
  gcloud artifacts repositories describe $REPO --location=$REGION >/dev/null 2>&1 || gcloud artifacts repositories create $REPO --repository-format=docker --location=$REGION --quiet
  # only 0.5 GB of images is free, so old ones go
  printf '[{"name":"old","action":{"type":"Delete"},"condition":{"tagState":"any","olderThan":"1d"}},{"name":"newest","action":{"type":"Keep"},"mostRecentVersions":{"keepCount":1}}]' > /tmp/autotrader-policy.json
  gcloud artifacts repositories set-cleanup-policies $REPO --location=$REGION --policy=/tmp/autotrader-policy.json --no-dry-run --quiet >/dev/null
  gcloud storage buckets describe "gs://$PROJECT-build" >/dev/null 2>&1 || gcloud storage buckets create "gs://$PROJECT-build" --location=$REGION --uniform-bucket-level-access --quiet
}
build() { # folder image
  say "Building $2 (a few minutes)"
  printf 'steps:\n- name: gcr.io/cloud-builders/docker\n  args: [build, -t, %s/%s:latest, .]\nimages: [%s/%s:latest]\noptions: {logging: CLOUD_LOGGING_ONLY}\n' "$IMG" "$2" "$IMG" "$2" > /tmp/autotrader-$2.yaml
  gcloud builds submit "$1" --config=/tmp/autotrader-$2.yaml --gcs-source-staging-dir="gs://$PROJECT-build/source" --quiet >/dev/null || die "The build failed. See Cloud Build > History."
  gcloud storage rm -r "gs://$PROJECT-build/source/**" --quiet >/dev/null 2>&1 || true
}
job() { # name task [more flags]
  local name=$1 task=$2; shift 2
  gcloud run jobs deploy "$name" --image="$IMG/api:latest" --region=$REGION --service-account="$RUNNER" --command=npx --args="tsx,src/job.ts,${task// /,}" \
    --cpu=1 --memory=2Gi --max-retries=0 --task-timeout=2h --tasks=1 --quiet "$@" >/dev/null
}
result() { # job name: run it, wait, and show what it said
  local ok=0; gcloud run jobs execute "$1" --region=$REGION --wait --quiet >/dev/null 2>&1 || ok=1
  sleep 8; gcloud logging read "resource.type=cloud_run_job AND resource.labels.job_name=$1 AND textPayload:(\"YAHOO\" OR \"[job]\")" --freshness=3h --limit=6 --order=desc --format='value(textPayload)' | tac
  return $ok
}
read_env() { # the variables as pasted, up to an empty line
  local line; while IFS= read -rs line; do line=${line%$'\r'}; [ -n "$line" ] || break; printf '%s\n' "$line"; done
}
secrets() {
  umask 077; local f; f=$(mktemp); trap "rm -f '$f'" EXIT
  say "1 of 3. Railway > backend > Variables > Raw Editor (ENV): copy everything, paste here, press Enter twice. Nothing is shown."
  read_env | grep -E '^[A-Z_]+=' | grep -vE '^(DATABASE_URL|PGSSL|PORT|PUBLIC_URL|ALLOWED_ORIGINS|NODE_|RAILWAY_|RESET_TRADING_DATA|YF_PYTHON|DASHBOARD_PASSWORD|BACKUP_KEY)' > "$f" || true
  for k in API_TOKEN BRIDGE_TOKEN INGEST_TOKEN GOOGLE_AI_API_KEY; do grep -qE "^$k=.+" "$f" && ! grep -qE "^$k=\"?\"?$" "$f" || die "$k was not in what you pasted. Nothing was saved."; done
  say "2 of 3. Neon > Connect: turn Connection pooling OFF, copy the address that starts with postgresql:// and paste it."
  local db; read -rs db; db=${db#psql }; db=${db//\'/}; [[ $db == postgres*neon.tech/* ]] || die "That is not a Neon address. Nothing was saved."
  [[ $db != *-pooler.* ]] || die "This is the pooled address. Turn Connection pooling off and copy again. Nothing was saved."
  say "3 of 3. The password for opening the app (at least 10 characters)."
  local pw; read -rs pw; [ ${#pw} -ge 10 ] || die "Too short. Nothing was saved."
  [[ $pw != *[\"\'\\\`\$\#]* ]] || die "Please choose one without quotes, \\, \` , \$ or #. Nothing was saved."
  local key; key=$(gcloud secrets versions access latest --secret=$SECRET 2>/dev/null | sed -n 's/^BACKUP_KEY=//p' || true)
  [ -n "$key" ] || key=$(openssl rand -hex 32)
  { printf 'DATABASE_URL="%s"\nDASHBOARD_PASSWORD="%s"\nBACKUP_KEY=%s\n' "$db" "$pw" "$key"; sed -n 's/^API_TOKEN=/BACKEND_API_TOKEN=/p' "$f"; } >> "$f"
  gcloud secrets describe $SECRET >/dev/null 2>&1 || gcloud secrets create $SECRET --replication-policy=automatic --quiet
  gcloud secrets versions add $SECRET --data-file="$f" --quiet >/dev/null
  # versions are free up to six
  gcloud secrets versions list $SECRET --filter='state=ENABLED' --sort-by=~createTime --format='value(name)' | tail -n +3 | while read -r v; do gcloud secrets versions destroy "$v" --secret=$SECRET --quiet >/dev/null; done
  rm -f "$f"
  gcloud secrets add-iam-policy-binding $SECRET --member="serviceAccount:$RUNNER" --role=roles/secretmanager.secretAccessor --quiet >/dev/null
}
live() {
  say "Starting the server and the app"
  local common=(--region=$REGION --service-account="$RUNNER" --allow-unauthenticated --min-instances=0 --max-instances=1 --cpu=1 --cpu-throttling --no-cpu-boost --set-secrets=/secrets/app.env=$SECRET:latest --quiet)
  # one server at most: a running backtest lives in its memory
  gcloud run deploy $API --image="$IMG/api:latest" --memory=2Gi --timeout=3600 --concurrency=80 --set-env-vars="SELF_URL=$API_URL,PUBLIC_URL=$WEB_URL" "${common[@]}" >/dev/null
  gcloud run deploy $WEB --image="$IMG/web:latest" --memory=512Mi --timeout=300 --concurrency=80 --set-env-vars="BACKEND_URL=$API_URL" "${common[@]}" >/dev/null
  job $JOB nightly --set-secrets=/secrets/app.env=$SECRET:latest --set-env-vars="PUBLIC_URL=$WEB_URL"
}
schedule() {
  local token; token=$(gcloud secrets versions access latest --secret=$SECRET | sed -n 's/^API_TOKEN=//p' | tr -d '"')
  gcloud run jobs add-iam-policy-binding $JOB --region=$REGION --member="serviceAccount:$RUNNER" --role=roles/run.invoker --quiet >/dev/null
  put() { local n=$1; shift; if gcloud scheduler jobs describe "$n" --location=$REGION >/dev/null 2>&1; then gcloud scheduler jobs update http "$n" --location=$REGION --quiet "${@//--headers=/--update-headers=}" >/dev/null; else gcloud scheduler jobs create http "$n" --location=$REGION --quiet "$@" >/dev/null; fi; }
  put autotrader-night --schedule="30 22 * * 1-5" --time-zone=Etc/UTC --http-method=POST --uri="https://run.googleapis.com/v2/projects/$PROJECT/locations/$REGION/jobs/$JOB:run" --oauth-service-account-email="$RUNNER"
  put autotrader-tick --schedule="*/30 * * * *" --time-zone=Etc/UTC --http-method=POST --uri="$API_URL/api/tick" --headers="x-api-key=$token" --attempt-deadline=900s
}
turn() { local n; for n in autotrader-night autotrader-tick; do gcloud scheduler jobs "$1" $n --location=$REGION --quiet >/dev/null; done; }

case ${1:-} in
  check)
    base; build backend api; job autotrader-check check
    say "Asking Yahoo for prices from Google's servers"
    result autotrader-check && say "Yahoo answers. Next: bash deploy/google.sh setup" || die "Yahoo did not answer well enough. Stop here and send the lines above to Claude." ;;
  setup)
    base; secrets; build backend api; build dashboard web; live; schedule; turn pause
    say "Ready. The database is still empty. Next: bash deploy/google.sh copy"
    echo "App:    $WEB_URL"; echo "Server: $API_URL" ;;
  copy)
    [[ -z ${2:-} || ${2:-} == --replace ]] || die "Only --replace may follow copy."
    say "Copying from Railway"
    job autotrader-copy "pull${2:+ $2}" --set-secrets=/secrets/app.env=$SECRET:latest --set-env-vars="OLD_URL=$OLD_URL"
    if result autotrader-copy; then turn resume; say "Copied, and the schedule is on. App: $WEB_URL"; else die "The copy failed and nothing was changed. Send the lines above to Claude."; fi ;;
  update) build backend api; build dashboard web; live; say "Live: $WEB_URL" ;;
  night) gcloud run jobs execute $JOB --region=$REGION --quiet >/dev/null; say "Started. It takes about 15 minutes." ;;
  schedule)
    case ${2:-} in on) turn resume ;; off) turn pause ;; *) die "Say on or off." ;; esac; say "Schedule ${2}." ;;
  restore)
    [ -f "${2:-}" ] || die "Give the backup file: bash deploy/google.sh restore FILE"
    umask 077; T=$(mktemp); trap 'rm -f "$T"' EXIT
    gcloud secrets versions access latest --secret=$SECRET | grep -v '^BACKUP_KEY=' > "$T"
    say "Paste the key that opens this backup."; read -rs k; F=$(realpath "$2")
    (cd backend && npm ci --silent && BACKUP_KEY="$k" ENV_FILE="$T" npx tsx src/job.ts restore "$F" ${3:-}) && { turn resume; say "Restored, and the schedule is on. App: $WEB_URL"; } || die "Nothing was changed." ;;
  backup-key)
    say "For the Drive script (opens only the encrypted file):"; gcloud secrets versions access latest --secret=$SECRET | sed -n 's/^BACKUP_KEY=//p' | tr -d '\n' | { read -r k || true; printf 'autotrader backup download' | openssl dgst -sha256 -hmac "$k" | sed 's/.* //'; }
    say "The key that opens the backups. Keep it in your password manager, not in Drive:"; gcloud secrets versions access latest --secret=$SECRET | sed -n 's/^BACKUP_KEY=//p' ;;
  *) sed -n '2,14p' "$0" ;;
esac
