export type Point = [number, number];
export type GeoPolygon = Point[][];

export interface Building {
  id: string;
  source: string;
  polygons: GeoPolygon[];
  h?: number;
  floors?: number;
  roof?: string;
  roofHeight?: number;
}

export interface Path {
  type: string;
  line: Point[];
  name?: string;
  surface?: string;
}

export type Plant = [x: number, north: number, species: number, scale: number, mapped: boolean];

export interface Surface {
  extent: [west: number, south: number, east: number, north: number];
  mesh: [columns: number, rows: number];
}

export interface BayFeatures extends Surface {
  context: Surface;
  roads: Path[];
  water: Path[];
  buildings: Building[];
  plants: Plant[];
}

export type HeightAt = (x: number, north: number) => number;
