# BillWeave Plugin SDK

This package is the public import boundary for trusted in-process BillWeave plugins. Plugins should import contracts
from `billweave_plugin_sdk`, never from `backend.app.*`.

The SDK exposes lifecycle hooks, host resource protocols, versioned execution disclosures, and
`ReceiptRecognizerV1`. BillWeave currently supplies the package at runtime; plugin ZIP files should not bundle their
own copy because the host validates `plugin_api_version` before installation.
