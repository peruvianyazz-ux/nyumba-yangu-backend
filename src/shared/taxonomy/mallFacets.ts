/** Public Mall filters: standard department, standard category and brand. Nothing else about a seller. */
export interface MallFacet {
  department_id: string;
  department: string;
  category_id: string;
  category: string;
  brand: string;
}

export interface ShelfFilter {
  department: string;
  category: string;
  brand: string;
}

export const NO_SHELF_FILTER: ShelfFilter = { department: '', category: '', brand: '' };

export interface FacetOption {
  id: string;
  name: string;
}

interface FacetSource {
  department_id?: string;
  department?: string;
  shelf_category_id?: string;
  shelf_category?: string;
  brand?: string;
}

const brandKey = (brand?: string) => (brand || '').trim().toLowerCase();

export function facetsFromListings(listings: FacetSource[]): MallFacet[] {
  return listings
    .filter((l) => l.department_id && l.shelf_category_id)
    .map((l) => ({
      department_id: l.department_id!,
      department: l.department || '',
      category_id: l.shelf_category_id!,
      category: l.shelf_category || '',
      brand: (l.brand || '').trim(),
    }));
}

export function matchesShelf(listing: FacetSource, filter: ShelfFilter): boolean {
  return (
    (!filter.department || listing.department_id === filter.department) &&
    (!filter.category || listing.shelf_category_id === filter.category) &&
    (!filter.brand || brandKey(listing.brand) === brandKey(filter.brand))
  );
}

const byName = (a: FacetOption, b: FacetOption) => a.name.localeCompare(b.name);

/** The chips to show: categories and brands appear once a department is chosen. */
export function shelfOptions(facets: MallFacet[], filter: ShelfFilter) {
  const departments = new Map<string, string>();
  const categories = new Map<string, string>();
  const brands = new Map<string, string>();
  for (const f of facets) {
    departments.set(f.department_id, f.department);
    if (f.department_id !== filter.department) continue;
    if (f.category_id !== f.department_id) categories.set(f.category_id, f.category);
    if (f.brand && (!filter.category || f.category_id === filter.category)) brands.set(brandKey(f.brand), f.brand);
  }
  const list = (map: Map<string, string>) => [...map].map(([id, name]) => ({ id, name })).sort(byName);
  return { departments: list(departments), categories: list(categories), brands: list(brands) };
}
