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
  "billweave_version": ">=0.3.0,<1.0.0",
  "plugin_api_version": ">=1.0.0,<2.0.0",
  "capabilities": ["example.action"],
  "resources": []
}
```

The entrypoint must reference a `BillWeavePlugin` subclass. Installed plugins are disabled by default.

```python
from billweave_plugin_sdk import BillWeavePlugin


class Plugin(BillWeavePlugin):
    def on_load(self, context):
        self.context = context

    def on_enable(self):
        self.context.logger.info("Example plugin enabled")
```

The context provides the plugin ID, plugin version, declared capabilities and host resources, data directory,
configuration directory, and a plugin-specific logger. Core extension points resolve enabled providers by manifest capability through the
plugin manager. A failing plugin is recorded as an error and does not prevent BillWeave from starting.

## Receipt parsing capability

Receipt parsing is provided by plugins declaring `receipt.recognizer`. BillWeave keeps attachment storage,
parse jobs, permissions, and parsed-result persistence in core while the plugin converts a receipt file into raw text
and structured candidates.

```python
from billweave_plugin_sdk import (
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

## Host resources

Plugins must declare privileged host services in `resources`. The current public resource is `model_gateway`.
Access is enforced at runtime, so calling the model gateway without declaring the resource fails even if the plugin
obtains the context object. Legacy `uses_models` manifests are read for upgrade compatibility but are normalized to
`resources: ["model_gateway"]` when newly installed or upgraded.

## Execution disclosures

Plugins that record or retain sensitive data for a specific execution return typed `PluginExecutionDisclosure`
objects from `get_execution_disclosures`. BillWeave renders the disclosure, collects explicit consent, stores the full
versioned declaration as a task snapshot, and validates it again in the worker before execution. A changed disclosure
revision therefore requires fresh consent instead of silently reusing an older approval.

The current disclosure kind is `sensitive_data_storage` with `per_execution` scope. This protocol is capability-neutral;
it is not tied to receipt diagnostics and can be used by future plugin capabilities.

Declaring the same capability is not a plugin conflict. Capabilities describe interchangeable or complementary
providers, and user-facing dispatch points should expose provider selection when their behavior has meaningful privacy,
cost, or quality differences. True incompatibilities should be declared explicitly by a future manifest conflict field
and checked when enabling a plugin instead of being inferred from a shared capability name.

The local parser implementation is maintained in the sibling `billweave_plugin_local_receipt_parser` repository. Build
its ZIP and upload it through System Settings > Plugin Management, then enable it before parsing receipts.
