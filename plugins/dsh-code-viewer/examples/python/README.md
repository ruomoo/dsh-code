# Python verification example

Stdlib-only billing demo used to verify the preview's Python support. No venv,
no third-party packages.

```sh
python3 app.py
```

## How to open it

In DSH, use this repository as the workspace, then:

**Files → `plugins/dsh-code-viewer/examples/python/app.py`**

Any viewer works (CodeMirror or Monaco); the semantic actions come from the
plugin's host routes, not from the renderer.

## Checklist

Every anchor below was verified against the running host (pyright via `ctx.lsp`):

| Action | Where | Expect |
|---|---|---|
| Go to definition | `app.py:14:35` (`BillingService`) | opens `service.py:9` |
| Go to definition | `app.py:35:23` (`create_invoice`) | opens `service.py:23` |
| Go to definition | `app.py:13:48` (`LineItem`) | opens `models.py:38` |
| Hover | `app.py:39:46` (`total` in `invoice.total`) | `(property) total: float` + docstring |
| Find references | `service.py:23:9` (`def create_invoice`) | two hits: `service.py:23` and `app.py:35` |
| Outline | any file | classes / methods / functions with nesting |
| Search | `Cmd/Ctrl+F` | finds `tax_rate_for`, `BillingError`, … |

Positions are **1-based line:column**, matching the plugin's request format.

## What each file covers

| File | Content |
|---|---|
| `models.py` | dataclasses, frozen dataclass, enum, `@property`, default factories |
| `utils.py` | module-level functions, keyword-only argument, dict lookup |
| `service.py` | class with `__init__`, private method, property-style totals, custom exception |
| `app.py` | cross-file imports, function composition, f-string expressions |
