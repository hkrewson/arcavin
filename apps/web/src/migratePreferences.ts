// Retain pins and draft layouts on the same origin. Only these two versioned
// key shapes belong to Studio. Never move credentials or another app's data.
const previousKey = /^rym{2}a\.(pins|interface\.v1)\.([0-9a-f-]{36}\.){2}[0-9a-f-]{36}$/;

export function migratePreferences() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (!previousKey.test(key)) continue;
      const target = "arcavin" + key.slice(key.indexOf("."));
      const value = localStorage.getItem(key);
      if (value === null) continue;
      if (localStorage.getItem(target) === null) localStorage.setItem(target, value);
      if (localStorage.getItem(target) === value) localStorage.removeItem(key);
    }
  } catch {
    // Storage may be blocked or full. Leave the source intact and allow sign-in.
  }
}
