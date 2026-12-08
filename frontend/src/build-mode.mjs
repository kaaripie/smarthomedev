// Vite folds this expression at build time; unbundled Node tests retain demo support.
export const demoBuild = import.meta.env?.VITE_API_MODE !== 'http';
