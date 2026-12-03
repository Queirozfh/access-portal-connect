type JsonObject = Record<string, any>;

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const object = value as JsonObject;
    return `{${Object.keys(object).sort().map(key => `${JSON.stringify(key)}:${canonical(object[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function same(a: unknown, b: unknown): boolean { return canonical(a) === canonical(b); }

/** Three-way merge: unchanged fields follow the other writer; divergent edits collide. */
type ConflictResolution = 'manual' | 'local';

function mergeValue(base: any, local: any, remote: any, path: string, conflicts: string[], resolution: ConflictResolution = 'manual'): any {
  if (same(local, base)) return remote;
  if (same(remote, base) || same(local, remote)) return local;

  if (base && local && remote && !Array.isArray(base) && !Array.isArray(local) && !Array.isArray(remote)) {
    const result: JsonObject = {};
    const keys = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)]);
    for (const key of keys) {
      const merged = mergeValue(base[key], local[key], remote[key], path ? `${path}.${key}` : key, conflicts, resolution);
      if (merged !== undefined) result[key] = merged;
    }
    return result;
  }

  if (Array.isArray(base) && Array.isArray(local) && Array.isArray(remote)) {
    if ([...base, ...local, ...remote].every(item => item === null || ['string', 'number', 'boolean'].includes(typeof item))) {
      const values = new Set([...base, ...local, ...remote]);
      const merged = new Set<any>();
      for (const value of values) {
        const b = base.includes(value), l = local.includes(value), r = remote.includes(value);
        if (l === b) { if (r) merged.add(value); }
        else if (r === b || l === r) { if (l) merged.add(value); }
        else conflicts.push(`${path}[${String(value)}]`);
      }
      return [...remote.filter(value => merged.has(value)), ...local.filter(value => merged.has(value) && !remote.includes(value))];
    }
    const identified = [...base, ...local, ...remote].every(item => item && typeof item === 'object' && !Array.isArray(item) && item.id != null);
    if (identified) return mergeIdentifiedArray(base, local, remote, path, conflicts, resolution);
  }

  conflicts.push(path || 'estado');
  return resolution === 'local' ? local : remote;
}

function mergeIdentifiedArray(base: any[], local: any[], remote: any[], path: string, conflicts: string[], resolution: ConflictResolution = 'manual') {
  const baseMap = new Map(base.map(item => [String(item.id), item]));
  const localMap = new Map(local.map(item => [String(item.id), item]));
  const remoteMap = new Map(remote.map(item => [String(item.id), item]));
  if (baseMap.size !== base.length || localMap.size !== local.length || remoteMap.size !== remote.length) {
    conflicts.push(path || 'lista');
    return remote;
  }
  const ids = new Set([...baseMap.keys(), ...localMap.keys(), ...remoteMap.keys()]);
  const merged = new Map<string, any>();
  for (const id of ids) {
    const b = baseMap.get(id), l = localMap.get(id), r = remoteMap.get(id);
    const value = mergeValue(b, l, r, `${path}[${id}]`, conflicts, resolution);
    if (value !== undefined) merged.set(id, value);
  }

  const baseOrder = base.map(item => String(item.id)).filter(id => merged.has(id));
  const localOrder = local.map(item => String(item.id)).filter(id => merged.has(id));
  const remoteOrder = remote.map(item => String(item.id)).filter(id => merged.has(id));
  const sharedBaseOrder = (order: string[]) => order.filter(id => baseMap.has(id)).join('\u0000');
  const baseShared = baseOrder.filter(id => baseMap.has(id)).join('\u0000');
  const localReordered = sharedBaseOrder(localOrder) !== baseShared;
  const remoteReordered = sharedBaseOrder(remoteOrder) !== baseShared;
  const orderConflict = localReordered && remoteReordered && sharedBaseOrder(localOrder) !== sharedBaseOrder(remoteOrder);
  if (orderConflict)
    conflicts.push(`${path || 'lista'} (ordem)`);

  const preferred = orderConflict && resolution === 'local' || localReordered && !remoteReordered ? localOrder : remoteOrder;
  const result = preferred.filter(id => merged.has(id));
  for (const id of localOrder) if (!result.includes(id)) result.push(id);
  for (const id of merged.keys()) if (!result.includes(id)) result.push(id);
  return result.map(id => merged.get(id));
}

export function mergeFinancialStates(base: JsonObject, local: JsonObject, remote: JsonObject, resolution: ConflictResolution = 'manual') {
  const conflicts: string[] = [];
  const state = mergeValue(base, local, remote, '', conflicts, resolution) as JsonObject;
  return { state, conflicts: [...new Set(conflicts)] };
}

const COLLECTION_NAMES: Record<string, string> = {
  items: 'lançamento', assets: 'ativo patrimonial', bills: 'conta', cards: 'cartão',
  reimbursements: 'reembolso', people: 'pessoa', peopleInBill: 'pessoa da fatura', categories: 'categoria',
};

export function summarizeFinancialChanges(before: JsonObject, after: JsonObject) {
  const changes: Array<{ collection: string; record: string; action: 'criado' | 'alterado' | 'removido'; fields?: string[]; before?: Record<string, unknown> | null; after?: Record<string, unknown> | null }> = [];
  const safeAuditValue = (key: string, value: unknown): unknown => {
    if (/(password|secret|token|pix|cpf|cnpj|phone|email|card.?number|api.?key)/i.test(key)) return '[redigido]';
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return typeof value === 'string' ? value.slice(0, 240) : value;
    if (Array.isArray(value)) return `[lista com ${value.length} item(ns)]`;
    if (typeof value === 'object') return '[estrutura alterada]';
    return String(value).slice(0, 120);
  };
  const snapshotFields = (item: Record<string, unknown> | undefined, fields: string[]) => item
    ? Object.fromEntries(fields.map(key => [key, safeAuditValue(key, item[key])]))
    : null;
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  for (const collection of keys) {
    const oldValue = before?.[collection], newValue = after?.[collection];
    if (Array.isArray(oldValue) && Array.isArray(newValue) && [...oldValue, ...newValue].every(item => item && typeof item === 'object' && item.id != null)) {
      const oldMap = new Map(oldValue.map(item => [String(item.id), item]));
      const newMap = new Map(newValue.map(item => [String(item.id), item]));
      for (const id of new Set([...oldMap.keys(), ...newMap.keys()])) {
        const oldItem = oldMap.get(id), newItem = newMap.get(id);
        const action = !oldItem ? 'criado' : !newItem ? 'removido' : 'alterado';
        if (oldItem && newItem && same(oldItem, newItem)) continue;
        const item = newItem || oldItem;
        const fields = action === 'alterado'
          ? [...new Set([...Object.keys(oldItem || {}), ...Object.keys(newItem || {})].filter(key => !same(oldItem?.[key], newItem?.[key])))].slice(0, 20)
          : Object.keys(item).slice(0, 20);
        changes.push({ collection: COLLECTION_NAMES[collection] || collection, record: String(item.name || item.desc || item.description || id).slice(0, 120), action,
          fields, before: snapshotFields(oldItem, fields), after: snapshotFields(newItem, fields) });
      }
    } else if (!same(oldValue, newValue)) {
      changes.push({ collection: COLLECTION_NAMES[collection] || collection, record: collection === 'settings' ? 'Preferências' : 'Dados gerais', action: 'alterado' });
    }
  }
  return changes.slice(0, 200);
}
