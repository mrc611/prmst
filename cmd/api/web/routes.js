const sections = new Set(["tasks", "deals", "contacts", "import", "cms", "settings"]);

export function routeHash(route) {
  if (route.view === "contact") return `#/contact/${route.contact}${route.deal ? `/deal/${route.deal}` : ""}`;
  if (route.view === "company") return `#/company/${route.company}`;
  return `#/${sections.has(route.view) ? route.view : "tasks"}`;
}

export function parseRoute(hash) {
  const path = hash.replace(/^#\/?/, "").split("/");
  if (path.length === 1 && sections.has(path[0])) return { view: path[0] };
  const id = (value) => /^[1-9]\d*$/.test(value || "") && Number.isSafeInteger(Number(value));
  if (path[0] === "company" && path.length === 2 && id(path[1])) return { view: "company", company: Number(path[1]) };
  if (path[0] === "contact" && id(path[1]) && (path.length === 2 || (path.length === 4 && path[2] === "deal" && id(path[3])))) {
    return { view: "contact", contact: Number(path[1]), deal: path[3] ? Number(path[3]) : null };
  }
  return null;
}
