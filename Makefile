.PHONY: env up down logs ps build test lint smoke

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
	cargo fmt --all -- --check || true
	cargo clippy --workspace --all-targets -- -D warnings
smoke:         ## curl checks against the running compose stack
	./infra/scripts/smoke.sh
