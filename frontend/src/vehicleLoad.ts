import type {Vehicle} from './LiveService';

export function loadRatio(bus: Vehicle): number | null {
  const {estimated_passengers: passengers, estimated_capacity: capacity} = bus;
  if (passengers == null || capacity == null || capacity <= 0) return null;
  return passengers / capacity;
}

export function loadColor(bus: Vehicle): string {
  const ratio = loadRatio(bus);
  if (ratio === null) return '#64748b';
  if (ratio >= 1) return '#dc2626';
  if (ratio >= 0.8) return '#b45309';
  return '#087f8c';
}
