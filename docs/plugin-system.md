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
