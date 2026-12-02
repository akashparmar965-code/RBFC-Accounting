// Shared store lookup for upload files that identify a store by something
// other than Master's exact Elevate Name. Every identifier on a Store Master
// row leads to that row: Elevate Name, QB Class Name (with or without its
// "-1234" suffix), VIP website no., Epay no., Ondigo number, Salesforce ID
// and the VIP/Epay/Ondigo street address. Explicit renames from the
// `store_name_mappings` table (Mapping Master > Store Mapping) win over all
// of these. A value that could mean two different stores is never guessed.

const AMBIGUOUS = Symbol("ambiguous");

const ADDRESS_WORDS = {
  avenue: "ave",
  street: "st",
  road: "rd",
  boulevard: "blvd",
  drive: "dr",
  highway: "hwy",
  turnpike: "tpke",
  east: "e",
  west: "w",
  north: "n",
  south: "s",
};

function text(v) {
  return v == null ? "" : String(v).trim();
}

function nameKey(v) {
  return text(v).toLowerCase().replace(/\s*-\s*/g, "-").replace(/\s+/g, " ");
}

/** Street part of an address (before the first comma); "" unless it starts with a house number. */
function addressKey(v) {
  const street = text(v).split(",")[0].toLowerCase().replace(/[.#]/g, " ").trim();
  if (!/^\d+\s/.test(street)) return "";
  return street
    .split(/\s+/)
    .map((w) => ADDRESS_WORDS[w] || w)
    .join(" ");
}

/** "TO - 868 E Broadway St" -> "868 E Broadway St" (market prefix removed). */
function withoutMarketPrefix(v) {
  return text(v).replace(/^[A-Za-z]{2}\s*-\s*/, "");
}

function add(index, key, store) {
  if (!key) return;
  const existing = index.get(key);
  if (existing === undefined) index.set(key, store);
  else if (existing !== store) index.set(key, AMBIGUOUS);
}

/**
 * Build the lookup used by resolveStoreName.
 * @param {Array} storeNameMappings - rows from `store_name_mappings`
 * @param {Array} storeMaster - rows from `stores`
 */
export function buildStoreNameMap(storeNameMappings, storeMaster) {
  const explicit = {};
  for (const m of storeNameMappings || []) {
    const raw = text(m.raw_name);
    const elevate = text(m.elevate_name);
    if (raw && elevate) explicit[raw] = elevate;
  }

  const exact = new Set();
  const names = new Map();
  const classes = new Map();
  const ids = new Map();
  const addresses = new Map();

  for (const s of storeMaster || []) {
    const store = text(s.elevate_name);
    if (!store) continue;
    exact.add(store);
    add(names, nameKey(store), store);
    const qb = text(s.elevate_name_new_qbo_class);
    add(classes, nameKey(qb), store);
    add(classes, nameKey(qb.replace(/\s*-\s*\d+$/, "")), store);
    for (const id of [s.vip_website_no, s.epay, s.ondigo_number, s.salesforce_id]) {
      add(ids, text(id).toLowerCase(), store);
    }
    for (const address of [s.vip_address, s.epay_address, s.ondigo_address, withoutMarketPrefix(store)]) {
      add(addresses, addressKey(address), store);
    }
  }

  return { explicit, exact, names, classes, ids, addresses };
}

/** Master's Elevate Name for `raw`, or `raw` (trimmed) unchanged if nothing identifies exactly one store. */
export function resolveStoreName(storeNameMap, raw) {
  const value = text(raw);
  if (!value || !storeNameMap || !storeNameMap.explicit) return value;
  if (storeNameMap.explicit[value]) return storeNameMap.explicit[value];
  if (storeNameMap.exact.has(value)) return value;

  const lookups = [
    [storeNameMap.names, nameKey(value)],
    [storeNameMap.classes, nameKey(value)],
    [storeNameMap.ids, value.toLowerCase()],
    [storeNameMap.addresses, addressKey(value) || addressKey(withoutMarketPrefix(value))],
  ];
  for (const [index, key] of lookups) {
    const hit = key ? index.get(key) : undefined;
    if (hit === AMBIGUOUS) return value;
    if (hit) return hit;
  }
  return value;
}

/**
 * Return rows with `field` replaced by the resolved Elevate Name; rows that
 * don't need changing are returned as the same object.
 */
export function remapStoreNamesInRows(rows, field, storeNameMap) {
  if (!rows || !rows.length || !storeNameMap || !storeNameMap.explicit) return rows;
  const cache = new Map();
  return rows.map((r) => {
    const raw = text(r[field]);
    if (!cache.has(raw)) cache.set(raw, resolveStoreName(storeNameMap, raw));
    const resolved = cache.get(raw);
    return resolved === raw ? r : { ...r, [field]: resolved };
  });
}
