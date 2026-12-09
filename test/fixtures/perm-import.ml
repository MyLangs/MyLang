// Run by test/language/permissions.test.ml: every way to import must obey the policy.
import "core:coreio";

try { import "LICENSE"; coreio.print("raw: ok"); } catch (e) { coreio.print("raw: " + e.code); }
try { import.as("../../LICENSE"); coreio.print("as: ok"); } catch (e) { coreio.print("as: " + e.code); }
try { import "./native.js"; coreio.print("native: ok"); } catch (e) { coreio.print("native: " + e.code); }
