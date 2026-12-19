export const MOTION_DURATIONS = {
  instant: 0.1,
  micro: 0.15,
  component: 0.21,
  page: 0.24,
  hero: 0.48,
} as const;

export const MOTION_EASING = {
  standard: [0.22, 1, 0.36, 1] as const,
  smooth: [0.4, 0, 0.2, 1] as const,
};

export const MOTION_DISTANCES = {
  pageY: 6,
  cardY: 8,
  drawerX: 24,
  staggerStep: 0.04,
} as const;

export const MOTION_SPRINGS = {
  snappy: { type: 'spring' as const, stiffness: 420, damping: 32, mass: 0.8 },
  gentle: { type: 'spring' as const, stiffness: 300, damping: 28, mass: 0.9 },
};
