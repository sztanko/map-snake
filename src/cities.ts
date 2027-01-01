export interface Preset {
  id: string
  name: string
  area: string
  lat: number
  lon: number
  size: number
  /** What the snake eats here. */
  food: string[]
}

export const PRESETS: Preset[] = [
  { id: 'london', name: 'London', area: 'Soho & Covent Garden', lat: 51.5128, lon: -0.1300, size: 2200, food: ['☕', '🍟', '🥧', '🍺'] },
  { id: 'paris', name: 'Paris', area: 'Étoile & Champs-Élysées', lat: 48.8705, lon: 2.3030, size: 2200, food: ['🥐', '🧀', '🥖', '🍷'] },
  { id: 'new-york', name: 'New York', area: 'Midtown Manhattan', lat: 40.7560, lon: -73.9835, size: 2400, food: ['🍕', '🥯', '🌭', '🍩'] },
  { id: 'budapest', name: 'Budapest', area: 'Parliament & Castle Hill', lat: 47.5000, lon: 19.0480, size: 2400, food: ['🥘', '🥞', '🍒', '🍷'] },
  { id: 'piliscsaba', name: 'Piliscsaba', area: 'Pilis hills, Hungary', lat: 47.6370, lon: 18.8300, size: 3400, food: ['🥘', '🍄', '🥞', '🍒'] },
  { id: 'funchal', name: 'Funchal', area: 'Old town & harbour, Madeira', lat: 32.6500, lon: -16.9090, size: 2400, food: ['🍌', '🐟', '🥭', '🍷'] },
  { id: 'atouguia', name: 'Atouguia', area: 'Calheta, Madeira', lat: 32.7270, lon: -17.1630, size: 3000, food: ['🍌', '🍯', '🥑', '🥃'] },
  { id: 'tokyo', name: 'Tokyo', area: 'Shibuya', lat: 35.6605, lon: 139.7010, size: 1800, food: ['🍣', '🍜', '🍙', '🍡'] },
  { id: 'rome', name: 'Rome', area: 'Centro Storico', lat: 41.8975, lon: 12.4790, size: 2200, food: ['🍝', '🍕', '🍨', '☕'] },
  { id: 'barcelona', name: 'Barcelona', area: 'Eixample & Sagrada Família', lat: 41.3965, lon: 2.1690, size: 2400, food: ['🥘', '🍤', '🍊', '🍷'] },
  { id: 'lisbon', name: 'Lisbon', area: 'Baixa & Alfama', lat: 38.7125, lon: -9.1390, size: 2200, food: ['🥧', '🐟', '🍒', '☕'] },
  { id: 'amsterdam', name: 'Amsterdam', area: 'Canal ring', lat: 52.3700, lon: 4.8910, size: 2200, food: ['🧇', '🧀', '🍟', '🐟'] },
  { id: 'berlin', name: 'Berlin', area: 'Mitte', lat: 52.5195, lon: 13.3980, size: 2400, food: ['🥨', '🌭', '🥙', '🍺'] },
  { id: 'istanbul', name: 'Istanbul', area: 'Galata & Eminönü', lat: 41.0215, lon: 28.9740, size: 2200, food: ['🥙', '🍵', '🐟', '🥯'] },
  { id: 'venice', name: 'Venice', area: 'Rialto & San Marco, on foot', lat: 45.4368, lon: 12.3345, size: 1500, food: ['🍝', '🦐', '🍨', '🍷'] },
  { id: 'san-francisco', name: 'San Francisco', area: 'North Beach & Chinatown', lat: 37.7975, lon: -122.4060, size: 2200, food: ['🦀', '🥠', '🌯', '🍞'] },
  { id: 'mexico-city', name: 'Mexico City', area: 'Roma & Condesa', lat: 19.4165, lon: -99.1660, size: 2400, food: ['🌮', '🥑', '🌯', '🌽'] },
  { id: 'hong-kong', name: 'Hong Kong', area: 'Central & Tsim Sha Tsui', lat: 22.2890, lon: 114.1640, size: 2600, food: ['🥟', '🍜', '🧋', '🥮'] },
  { id: 'sydney', name: 'Sydney', area: 'Harbour & CBD', lat: -33.8635, lon: 151.2090, size: 2400, food: ['🥝', '🥩', '🦐', '☕'] },
  { id: 'buenos-aires', name: 'Buenos Aires', area: 'Microcentro', lat: -34.6055, lon: -58.3800, size: 2400, food: ['🥩', '🥟', '🧉', '🍷'] },
]

export const WORLD_FOOD = ['🍎', '🍕', '🍩', '🍉', '🍓', '🧁']
