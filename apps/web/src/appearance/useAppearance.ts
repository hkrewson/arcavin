import {
  useState,
  useMemo,
  useEffect,
  useSyncExternalStore,
  useRef,
} from "react";
import {
  ApiError,
  appearanceClient,
  type AppearancePreferences,
  type AppearanceValues,
  type StoredTheme,
} from "@arcavin/api-client";
import {
  type ThemeDefinition,
  safeTheme,
  themeVariables,
  type Appearance,
  type Density,
} from "@arcavin/themes";

export const scopes = {
  personal: "My appearance",
  workspace: "Workspace defaults",
  installation: "Installation defaults",
};
export type Scope = keyof typeof scopes;
export const keys = ["theme_id", "mode", "density"] as const;
type Choice = { theme_id: string; mode: Appearance; density: Density };
const defaults: Choice = {
  theme_id: "arcavin-classic",
  mode: "system",
  density: "compact",
};
function merge(base: Choice, values?: AppearanceValues): Choice {
  return {
    theme_id: values?.theme_id ?? base.theme_id,
    mode:
      values?.mode === "dark" ||
      values?.mode === "light" ||
      values?.mode === "system"
        ? values.mode
        : base.mode,
    density:
      values?.density === "comfortable" ||
      values?.density === "standard" ||
      values?.density === "compact"
        ? values.density
        : base.density,
  };
}
const media = "(prefers-color-scheme: dark)";
function subscribe(fn: () => void) {
  const m = window.matchMedia(media);
  m.addEventListener("change", fn);
  return () => m.removeEventListener("change", fn);
}
type Snapshot = {
  token: string;
  entries: StoredTheme[];
  preferences: AppearancePreferences;
};
export function useAppearance(token: string | undefined) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [refresh, reload] = useState(0);
  const [scope, setScope] = useState<Scope>("personal");
  const [draft, setDraft] = useState<AppearanceValues>();
  const [compare, setCompare] = useState(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");
  const generation = useRef(0);
  const dark = useSyncExternalStore(
    subscribe,
    () => window.matchMedia(media).matches,
  );
  const current = snapshot?.token === token ? snapshot : undefined;
  const preferences = current?.preferences;
  const themes = useMemo(() => {
    const entries = current?.entries ?? [];
    const custom = entries
      .filter((t) => t.scope !== "builtin")
      .map((t) => t.definition as ThemeDefinition);
    return {
      custom,
      choices: entries.map((entry) => {
        const id = (entry.definition as { id: string }).id;
        return {
          ...safeTheme(id, custom),
          scope: entry.scope,
          id,
          version: entry.version,
          definition: entry.definition as ThemeDefinition,
        };
      }),
    };
  }, [current?.entries]);
  useEffect(() => {
    const run = ++generation.current;
    setSnapshot(undefined);
    setScope("personal");
    setDraft(undefined);
    setFailure("");
    setNotice("");
    setCompare(false);
    setPending(false);
    if (!token) return;
    const client = appearanceClient(token);
    Promise.all([client.list(), client.preferences()])
      .then(([entries, prefs]) => {
        if (
          !Array.isArray(entries) ||
          entries.some(
            (t) =>
              !t ||
              typeof (t.definition as { id?: unknown } | null)?.id !== "string",
          ) ||
          !prefs?.personal?.values ||
          !prefs.workspace?.values ||
          !prefs.installation?.values ||
          !prefs.effective
        )
          throw Error("Incomplete appearance data");
        if (run === generation.current)
          setSnapshot({ token, entries, preferences: prefs });
      })
      .catch(() => {
        if (run === generation.current)
          setFailure("Could not load appearance. Try again or sign in again.");
      });
    return () => {
      generation.current++;
    };
  }, [token, refresh]);
  const saved = preferences?.[scope].values ?? {};
  const values = preferences ? (draft ?? saved) : {};
  const installation = merge(defaults, preferences?.installation.values);
  const workspace = merge(installation, preferences?.workspace.values);
  const inherited =
    scope === "personal"
      ? workspace
      : scope === "workspace"
        ? installation
        : defaults;
  const original = merge(inherited, saved);
  const next = merge(inherited, values);
  const dirty =
    !!preferences &&
    keys.some((k) => (saved[k] ?? null) !== (values[k] ?? null));
  const active = dirty
    ? compare
      ? original
      : next
    : preferences
      ? merge(defaults, preferences.effective)
      : defaults;
  const mode = (v: Choice) =>
    v.mode === "system" ? (dark ? "dark" : "light") : v.mode;
  const resolve = (id: string) => themes.choices.find((t) => t.id === id);
  const variables = (v: Choice) =>
    themeVariables(
      resolve(v.theme_id)?.theme ?? safeTheme("arcavin-classic").theme,
      mode(v),
      v.density,
    );
  const before = variables(original),
    after = variables(next);
  const invalid =
    !!preferences &&
    (!resolve(next.theme_id) || !!resolve(next.theme_id)?.error);
  function change(value: AppearanceValues) {
    setCompare(false);
    setDraft(value);
    setNotice("");
  }
  function revert() {
    setCompare(false);
    setDraft(undefined);
    setNotice("");
  }
  async function save() {
    if (!dirty || !token || !current || pending || invalid) return;
    const run = generation.current;
    setPending(true);
    setFailure("");
    setNotice("");
    try {
      const updated = await appearanceClient(token).save(
        scope,
        values,
        current.preferences[scope].version,
      );
      if (run !== generation.current) return;
      setSnapshot({ ...current, preferences: updated });
      revert();
      setNotice(
        scope === "personal"
          ? "Appearance saved."
          : scopes[scope] + " saved. Personal overrides still apply.",
      );
    } catch (error) {
      if (run === generation.current)
        setFailure(
          error instanceof ApiError && error.status === 409
            ? "These preferences changed elsewhere. Reload before editing again."
            : "Could not confirm the save. Reload to check the saved settings.",
        );
    } finally {
      if (run === generation.current) setPending(false);
    }
  }
  return {
    async storeTheme(definition: ThemeDefinition, version?: number) {
      if (!current || !token) throw Error("Session ended");
      const run = generation.current;
      const client = appearanceClient(token);
      const entry =
        version === undefined
          ? await client.create(definition)
          : await client.update(definition.id, definition, version);
      if (run !== generation.current) return;
      const entries =
        version === undefined
          ? [...current.entries, entry]
          : current.entries.map((t) =>
              (t.definition as ThemeDefinition).id === definition.id
                ? entry
                : t,
            );
      setSnapshot({ ...current, entries });
      change({ ...values, theme_id: definition.id });
      setNotice(
        "Theme saved. Save any pending appearance changes to keep this selection.",
      );
    },
    active,
    preferences,
    scope,
    values,
    saved,
    dirty,
    pending,
    compare,
    failure,
    notice,
    change,
    revert,
    save,
    invalid,
    themes,
    original,
    next,
    inherited,
    before,
    after,
    resolve,
    mode,
    reload: () => reload((v) => v + 1),
    toggle: () => setCompare((v) => !v),
    switchScope: (v: Scope) => {
      if (!dirty) {
        revert();
        setScope(v);
      }
    },
  };
}
export type Controller = ReturnType<typeof useAppearance>;
