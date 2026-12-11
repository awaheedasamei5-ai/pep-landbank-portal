type SearchableStop = { name: string; area: string };

export function searchBannerStops<T extends SearchableStop>(stops: readonly T[], query: string): readonly T[] {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return stops;
  return stops.filter(({ name, area }) => {
    const searchable = `${name} ${area}`.toLocaleLowerCase();
    return words.every(word => searchable.includes(word));
  });
}

export function addBannerStops(selected: string[], ids: Iterable<string>): string[] {
  const merged = new Set(selected);
  for (const id of ids) merged.add(id);
  return merged.size === selected.length ? selected : [...merged];
}

export function toggleBannerStop(selected: string[], id: string): string[] {
  return selected.includes(id) ? selected.filter(key => key !== id) : [...selected, id];
}

export function moveBannerStop(selected: string[], id: string, direction: -1 | 1): string[] {
  const index = selected.indexOf(id);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= selected.length) return selected;
  const next = [...selected];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}
