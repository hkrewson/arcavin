export function destinationEngine(connector = "postgresql") {
  switch (connector) {
    case "postgresql":
      return "PostgreSQL";
    case "mysql":
      return "MySQL";
    case "sqlite":
      return "SQLite";
    default:
      throw new Error("Unsupported destination");
  }
}
