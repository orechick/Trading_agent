import { Entry } from "@napi-rs/keyring";

// The operating system's own password store: Keychain on macOS, Credential Manager on Windows, Secret Service on Linux.
const entry = (key) => new Entry("Financial Hub Connector", key);

export const vault = {
  get(key) {
    try {
      const v = entry(key).getPassword();
      return v ? JSON.parse(v) : null;
    } catch {
      return null;
    }
  },
  /** Throws when the store is not available; there is deliberately no fallback to a file. */
  set(key, value) {
    entry(key).setPassword(JSON.stringify(value));
  },
  remove(key) {
    try {
      entry(key).deletePassword();
    } catch { /* it was not there */ }
  },
};
