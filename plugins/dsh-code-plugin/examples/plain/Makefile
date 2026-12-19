# Makefile sample (no extension).
APP := billing
.PHONY: build test clean

build:
	@echo "building $(APP)"
	npm run build

test: build
	npm test

clean:
	rm -rf dist
