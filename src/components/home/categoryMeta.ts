import { Car, Cpu, GraduationCap, Hotel, Landmark, Layers, Scale, Scissors, ShoppingBag, Stethoscope, Utensils, Wrench, type LucideIcon } from 'lucide-react';

/** One consistent line icon per directory category (the old UI used coloured emoji). */
export const CATEGORY_ICONS: Record<string, LucideIcon> = {
  Tech: Cpu,
  Food: Utensils,
  Hotels: Hotel,
  Health: Stethoscope,
  Finance: Landmark,
  Retail: ShoppingBag,
  Auto: Car,
  Education: GraduationCap,
  Beauty: Scissors,
  Services: Scale,
  Artisans: Wrench,
};

export const categoryIcon = (key: string): LucideIcon => CATEGORY_ICONS[key] ?? Layers;

/** Commercial hubs people look for first. Curated, and each maps to a real state page. */
export const POPULAR_PLACES: ReadonlyArray<{ label: string; stateKey: string }> = [
  { label: 'Lagos', stateKey: 'lagos' },
  { label: 'Abuja', stateKey: 'fct' },
  { label: 'Port Harcourt', stateKey: 'rivers' },
  { label: 'Kano', stateKey: 'kano' },
  { label: 'Ibadan', stateKey: 'oyo' },
  { label: 'Enugu', stateKey: 'enugu' },
  { label: 'Onitsha', stateKey: 'anambra' },
  { label: 'Lokoja', stateKey: 'kogi' },
];
