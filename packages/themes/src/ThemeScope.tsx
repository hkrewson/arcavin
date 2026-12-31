import {
  createContext,
  useContext,
  useMemo,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  safeTheme,
  themeVariables,
  type Density,
  type Appearance,
} from "./theme.js";


const Variables = createContext<Record<string, string>>({});
export const useThemeVariables = () => useContext(Variables);
const query = "(prefers-color-scheme: dark)";
function subscribe(change: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener("change", change);
  return () => media.removeEventListener("change", change);
}
export function ThemeScope({
  id = "arcavin-classic",
  appearance = "system",
  density = "compact",
  custom,
  className = "",
  children,
}: {
  id?: string;
  appearance?: Appearance;
  density?: Density;
  custom?: readonly unknown[];
  className?: string;
  children: ReactNode;
}) {
  const dark = useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
  const mode = appearance === "system" ? (dark ? "dark" : "light") : appearance;
  const { theme, error } = useMemo(() => safeTheme(id, custom), [id, custom]);
  const style = useMemo(
    () => themeVariables(theme, mode, density),
    [theme, mode, density],
  );
  return (
    <div
      className={"ry " + className}
      data-theme={mode}
      data-palette={theme.id}
      data-density={density}
      style={style as CSSProperties}
    >
      {error && <div role="alert">Classic restored. {error}</div>}
      <Variables.Provider value={style}>{children}</Variables.Provider>
    </div>
  );
}
