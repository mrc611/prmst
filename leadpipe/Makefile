SHELL := /bin/bash

.PHONY: vet test gate migrate smoke opsec-audit build

vet:
	go vet ./...

test:
	go test ./... -count=1 -race

gate: vet test

build:
	go build ./...

migrate:
	go run ./cmd/migrate

smoke:
	go run ./cmd/smoke

opsec-audit:
	bash scripts/opsec-audit.sh
