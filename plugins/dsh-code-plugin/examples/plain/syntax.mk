# syntax.mk — Makefile syntax coverage for the CodeMirror makefile grammar.
# The grammar only tokenizes, so target names don't need to exist.

SHELL    := /bin/bash
PROJECT   = dsh-code-plugin
VERSION  ?= 0.1.0
SOURCES  := $(wildcard src/*.js src/**/*.jsx)
DIST     := dist
OBJS     := $(patsubst src/%.js,$(DIST)/%.o,$(SOURCES))
LDFLAGS  += -lm
export PROJECT
unexport LDFLAGS

# `include` / `-include` directives (both optional here so the file parses stand-alone).
-include ../common.mk
-include local.mk
vpath %.c src:vendor

# Conditionals: ifeq / ifneq / else / endif.
ifeq ($(DEBUG),1)
  CFLAGS := -O0 -g3
else ifeq ($(DEBUG),0)
  CFLAGS := -O2 -DNDEBUG
else
  $(warning DEBUG is '$(DEBUG)'; defaulting to -O2)
  CFLAGS := -O2
endif

ifneq ($(strip $(SOURCES)),)
  HAS_SOURCE := yes
endif

.PHONY: all build test clean help
.DEFAULT_GOAL := all

all: build

# Ordinary rule + automatic variables ($@ $< $^) + order-only prerequisite (|).
build: $(OBJS) | $(DIST)
	$(CC) $(CFLAGS) $(LDFLAGS) -o $@ $^
	@echo "built $(PROJECT) v$(VERSION)"

# Pattern rule + recursive variable expansion + $(@D) dir part.
$(DIST)/%.o: src/%.js
	@mkdir -p $(@D)
	$(CC) $(CFLAGS) -c $< -o $@

$(OBJS): | $(DIST)

$(DIST):
	@mkdir -p $@

# Multi-line `define` block.
define run-test
	@echo "==> running $${1}"
	$(MAKE) -C test $${1}
endef

test: build
	$(call run-test,unit)
	$(call run-test,integration)

# Target-specific variable.
test: CFLAGS += -fsanitize=address

# Double-colon (`::`) rule and the - / + recipe prefixes.
check::
	-$(CC) $(CFLAGS) -o test/runner test/runner.c
	+$(MAKE) -C test check || true

clean:
	$(RM) $(OBJS) version.txt
	rm -rf $(DIST)

help:
	@printf '%s\n' \
	  "build   compile $(PROJECT)" \
	  "test    run test suites" \
	  "clean   remove build outputs"
