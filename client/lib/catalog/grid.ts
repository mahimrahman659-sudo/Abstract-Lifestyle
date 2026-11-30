/**
 * Shared responsive card grids (home page + product listing use the same
 * column counts and gaps).
 *
 * Products: 2 → 3 → 4 columns on a CSS grid, left aligned, so a short last row
 * reads as a normal catalogue grid instead of a centred orphan. Item classes
 * only ever add cell-level styling — the grid itself owns column widths.
 */
export const PRODUCT_GRID_CLASS = 'grid grid-cols-2 gap-x-4 gap-y-9 md:grid-cols-3 xl:grid-cols-4';
export const PRODUCT_GRID_ITEM_CLASS = 'min-w-0';
