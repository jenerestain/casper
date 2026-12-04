.PHONY: env up down logs ps build test lint smoke web-check e2e

env:           ## create .env with generated secrets
	@./infra/scripts/init-env.sh
up: env        ## build and start everything
	docker compose up -d --build
down:
	docker compose down
logs:
	docker compose logs -f --tail=100
ps:
	docker compose ps
test:          ## cargo test --workspace incl. WS integration (throwaway Postgres)
	./infra/scripts/test-integration.sh
lint:
	cargo fmt --all -- --check
	cargo clippy --workspace --all-targets -- -D warnings
smoke:         ## curl checks against the running compose stack
	./infra/scripts/smoke.sh
web-check:     ## typecheck + lint + unit tests + build of apps/web
	cd apps/web && npm ci && npm run typecheck && npm run lint && npm test && npm run build
e2e:           ## Playwright against the running compose stack (rebuild web first: docker compose up -d --build web); starts/stops a throwaway SMTP catcher for the recovery test
	./infra/scripts/mail-catcher.sh up
	cd apps/web && npx playwright test; st=$$?; cd ../.. && ./infra/scripts/mail-catcher.sh down; exit $$st
