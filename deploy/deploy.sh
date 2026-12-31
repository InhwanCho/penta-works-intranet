#!/usr/bin/env bash
set -Eeuo pipefail

APP_DIR=/home/inhwan/apps/pentaworks-intranet
ENV_FILE=/home/inhwan/pentaworks-secrets/intranet.env
REPOSITORY_URL=https://github.com/InhwanCho/penta-works-intranet.git

if [[ ! -f "$ENV_FILE" ]]; then
    echo "Missing environment file: $ENV_FILE" >&2
    exit 1
fi

if [[ ! -d "$APP_DIR/.git" ]]; then
    existing_compose="$APP_DIR/docker-compose.yml"
    if [[ -f "$existing_compose" ]]; then
        docker compose --env-file "$ENV_FILE" -f "$existing_compose" down
    fi
    find "$APP_DIR" -mindepth 1 -maxdepth 1 -not -name '.git' -exec rm -rf -- {} +
    git clone --branch main --single-branch "$REPOSITORY_URL" "$APP_DIR"
else
    if ! git -C "$APP_DIR" diff --quiet \
        || ! git -C "$APP_DIR" diff --cached --quiet \
        || [[ -n "$(git -C "$APP_DIR" ls-files --others --exclude-standard)" ]]; then
        git -C "$APP_DIR" stash push --include-untracked \
            --message "jenkins-predeploy-$(date +%Y%m%d-%H%M%S)"
    fi
    previous=$(git -C "$APP_DIR" rev-parse HEAD)
    git -C "$APP_DIR" fetch origin main
    git -C "$APP_DIR" checkout main
    git -C "$APP_DIR" merge --ff-only origin/main
fi

cd "$APP_DIR"
# The standalone tracker never changes the web images or applies migrations.
if [[ -n ${previous:-} && "$previous" != "$(git rev-parse HEAD)" ]] \
    && git diff --quiet "$previous" HEAD -- . ':!tracker/' ':!docs/' ':!AGENTS.md' ':!deploy/deploy.sh' \
    && ! git diff --quiet "$previous" HEAD -- tracker/ \
    && curl -fsS http://127.0.0.1:8280/actuator/health >/dev/null \
    && curl -fsS http://127.0.0.1:3300/mri-tracking >/dev/null; then
    echo "Tracker updated without restarting web services"
    exit 0
fi
compose=(docker compose --project-name pentaworks-intranet --env-file "$ENV_FILE")
if ! docker network inspect pentaworks-integration >/dev/null 2>&1; then
    docker network create pentaworks-integration >/dev/null
fi
bash deploy/check-meeting-reader.sh "$ENV_FILE"
if docker ps --format '{{.Names}}' | grep -qx 'pentaworks-intranet-db'; then
    bash deploy/backup.sh
fi
"${compose[@]}" build backend frontend
"${compose[@]}" up -d database
for attempt_no in $(seq 1 30); do
    if docker exec pentaworks-intranet-db healthcheck.sh --connect --innodb_initialized >/dev/null 2>&1; then
        break
    fi
    sleep 2
done
docker exec pentaworks-intranet-db sh -lc \
  'mariadb -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE" -e "CREATE TABLE IF NOT EXISTS schema_migrations (version VARCHAR(100) NOT NULL PRIMARY KEY, applied_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"'
service_schema_applied=$(docker exec pentaworks-intranet-db sh -lc \
  'mariadb -Nse "SELECT COUNT(*) FROM schema_migrations WHERE version=\"002_service_schema\"" -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"')
if [[ "$service_schema_applied" != "1" ]]; then
    docker exec -i pentaworks-intranet-db sh -lc \
      'mariadb -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"' \
      < database/init/002_service_schema.sql
fi
remove_manufacturing_applied=$(docker exec pentaworks-intranet-db sh -lc \
  'mariadb -Nse "SELECT COUNT(*) FROM schema_migrations WHERE version=\"003_remove_manufacturing_fields\"" -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"')
if [[ "$remove_manufacturing_applied" != "1" ]]; then
    docker exec -i pentaworks-intranet-db sh -lc \
      'mariadb -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"' \
      < database/init/003_remove_manufacturing_fields.sql
fi
accounting_role_applied=$(docker exec pentaworks-intranet-db sh -lc \
  'mariadb -Nse "SELECT COUNT(*) FROM schema_migrations WHERE version=\"004_accounting_role\"" -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"')
if [[ "$accounting_role_applied" != "1" ]]; then
    docker exec -i pentaworks-intranet-db sh -lc \
      'mariadb -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"' \
      < database/init/004_accounting_role.sql
fi
service_equipment_applied=$(docker exec pentaworks-intranet-db sh -lc \
  'mariadb -Nse "SELECT COUNT(*) FROM schema_migrations WHERE version=\"005_service_equipment\"" -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"')
if [[ "$service_equipment_applied" != "1" ]]; then
    docker exec -i pentaworks-intranet-db sh -lc \
      'mariadb -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"' \
      < database/init/005_service_equipment.sql
fi
drop_systems_json_applied=$(docker exec pentaworks-intranet-db sh -lc \
  'mariadb -Nse "SELECT COUNT(*) FROM schema_migrations WHERE version=\"006_drop_systems_json\"" -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"')
if [[ "$drop_systems_json_applied" != "1" ]]; then
    docker exec -i pentaworks-intranet-db sh -lc \
      'mariadb -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"' \
      < database/init/006_drop_systems_json.sql
fi
normalize_service_json_applied=$(docker exec pentaworks-intranet-db sh -lc \
  'mariadb -Nse "SELECT COUNT(*) FROM schema_migrations WHERE version=\"007_normalize_service_json\"" -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"')
if [[ "$normalize_service_json_applied" != "1" ]]; then
    docker exec -i pentaworks-intranet-db sh -lc \
      'mariadb -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"' \
      < database/init/007_normalize_service_json.sql
fi
drop_normalized_json_applied=$(docker exec pentaworks-intranet-db sh -lc \
  'mariadb -Nse "SELECT COUNT(*) FROM schema_migrations WHERE version=\"008_drop_normalized_json\"" -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"')
if [[ "$drop_normalized_json_applied" != "1" ]]; then
    docker exec -i pentaworks-intranet-db sh -lc \
      'mariadb -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"' \
      < database/init/008_drop_normalized_json.sql
fi
mreyes_site_id_applied=$(docker exec pentaworks-intranet-db sh -lc \
  'mariadb -Nse "SELECT COUNT(*) FROM schema_migrations WHERE version=\"009_mreyes_site_id\"" -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"')
if [[ "$mreyes_site_id_applied" != "1" ]]; then
    docker exec -i pentaworks-intranet-db sh -lc \
      'mariadb -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"' \
      < database/init/009_mreyes_site_id.sql
fi
service_workflow_applied=$(docker exec pentaworks-intranet-db sh -lc \
  'mariadb -Nse "SELECT COUNT(*) FROM schema_migrations WHERE version=\"010_service_workflow\"" -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"')
if [[ "$service_workflow_applied" != "1" ]]; then
    docker exec -i pentaworks-intranet-db sh -lc \
      'mariadb -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"' \
      < database/init/010_service_workflow.sql
fi
for migration in 011_work_logs 012_workshop_repairs 013_accounting 014_accounting_import 015_sessions_sync_history 016_session_charset 017_tax_invoices 018_invoice_issuer_contact 019_retire_service_records 020_remove_retired_tables 021_restore_workshop_repairs 022_cash_planning 023_invoice_customers 024_card_cash_details 025_counterparty_ledger 026_bank_transaction_memo 027_cash_plan_amount_pending 028_cash_execution 029_bank_review 030_payroll_plan_titles 031_invoice_issue_time 032_invoice_schedule 033_card_statement 034_invoice_corrections 035_card_statement_match 036_invoice_archive 037_ledger_invoice 038_workshop_repair_status 039_workshop_repair_details 040_vendor_work_tracking 041_bank_review_invoice 042_purchase_invoice_approval 043_purchase_bank_link 044_purchase_credit 045_zero_purchase 046_original_ledger 047_invoice_sources 048_kt_card_matches 049_original_ledger_bank_link 050_bank_receipt_party 051_invoice_schedule_time 052_invoice_email_history 053_cash_contract_end 054_cash_undated 055_purchase_cash_plan 056_card_aliases 057_finance_followup 058_purchase_collation 059_research_notes 060_recurring_invoices 061_research_collaboration 062_recurring_business_day 063_research_workspace 064_mri_auctions 065_mri_results 066_remove_research_samples 067_remove_attached_research_samples 068_imaging_auctions 069_imaging_sales 070_cash_match_window 071_research_card_link 072_imaging_tracker 073_project_topics 074_party_links 075_depositors 076_ledger_exclusions 077_financing 078_equipment 079_research_statement; do
    applied=$(docker exec pentaworks-intranet-db sh -lc \
      'mariadb -Nse "SELECT COUNT(*) FROM schema_migrations WHERE version=\"'"$migration"'\"" -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"')
    if [[ "$applied" != "1" ]]; then
        if [[ "$migration" == "020_remove_retired_tables" ]]; then
            "${compose[@]}" stop backend frontend
        fi
        docker exec -i pentaworks-intranet-db sh -lc \
          'mariadb -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"' \
          < "database/init/$migration.sql"
    fi
done

"${compose[@]}" up -d --remove-orphans

for attempt_no in $(seq 1 45); do
    if curl --fail --silent http://127.0.0.1:8280/actuator/health >/dev/null \
        && curl --fail --silent http://127.0.0.1:3300/login >/dev/null; then
        "${compose[@]}" ps
        exit 0
    fi
    sleep 2
done

"${compose[@]}" ps
"${compose[@]}" logs --tail=150 backend frontend
exit 1
