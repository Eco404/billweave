# BillWeave plugin system

BillWeave plugins are trusted Python packages loaded into the backend process. A plugin has the same access to the
process and filesystem as BillWeave itself. Only install packages from sources you trust.

## Runtime directories

- `plugins/<plugin-id>/`: installed plugin code
- `plugin_data/<plugin-id>/`: persistent plugin-generated data
- `config/<plugin-id>/`: persistent plugin configuration

Uninstalling a plugin removes its code and registry entry. Data and configuration are preserved unless the
administrator explicitly chooses to purge them.

## Archive format

Upload a ZIP containing `plugin.json` at its root. A single wrapper directory is also accepted.

```json
{
  "id": "example-plugin",
  "name": "Example plugin",
  "version": "1.0.0",
  "description": "An example BillWeave plugin",
  "author": "Example author",
  "homepage": "https://example.com",
  "entrypoint": "example_plugin:Plugin",
  "billweave_version": ">=0.1.0,<1.0.0",
  "capabilities": ["example.action"]
}
```

The entrypoint must reference a `BillWeavePlugin` subclass. Installed plugins are disabled by default.

```python
from backend.app.plugins import BillWeavePlugin


class Plugin(BillWeavePlugin):
    def on_load(self, context):
        self.context = context

    def on_enable(self):
        self.context.logger.info("Example plugin enabled")
```

The context provides the plugin ID, plugin version, declared capabilities, data directory, configuration directory,
and a plugin-specific logger. Core extension points resolve enabled providers by manifest capability through the
plugin manager. A failing plugin is recorded as an error and does not prevent BillWeave from starting.

## Receipt recognition capability

Receipt recognition is provided by plugins declaring `receipt.recognizer`. BillWeave keeps attachment storage,
parse jobs, permissions, and parsed-result persistence in core while the plugin converts a receipt file into raw text
and structured candidates.

```python
from backend.app.plugins import (
    BillWeavePlugin,
    ReceiptRecognitionRequest,
    ReceiptRecognitionResult,
)


class Plugin(BillWeavePlugin):
    def recognize_receipt(self, request: ReceiptRecognitionRequest) -> ReceiptRecognitionResult:
        return ReceiptRecognitionResult(raw_text="...", parsed_result={"items": []})

    def refresh_parsed_result(self, parsed_result):
        return parsed_result
```

Multiple plugins may provide the capability at the same time. BillWeave automatically uses the provider when exactly
one is available and asks the user to choose when multiple providers are enabled. Every parse job records the selected
plugin ID so edited results continue to use the same provider's normalization rules. Parsing creates a failed job with
`error.receipt.recognizer_unavailable` when no valid provider is enabled. Existing parsed results remain editable when
their recognizer is unavailable.

Declaring the same capability is not a plugin conflict. Capabilities describe interchangeable or complementary
providers, and user-facing dispatch points should expose provider selection when their behavior has meaningful privacy,
cost, or quality differences. True incompatibilities should be declared explicitly by a future manifest conflict field
and checked when enabling a plugin instead of being inferred from a shared capability name.

The local OCR implementation is maintained in the sibling `billweave_plugin_receipt_recognition` repository. Build
its ZIP and upload it through System Settings > Plugin Management, then enable it before parsing receipts.
